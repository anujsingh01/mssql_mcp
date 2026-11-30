#!/usr/bin/env node
// The morning copy: pulls sales from SQL Server, already shaped by the golden rules, into a small local
// database (data/companies/<id>/local.sqlite), so questions answer in about a second and still work without the VPN.
//   node scripts/sync-local.js           -> refresh (full copy the first time, then the last 2 months)
//   node scripts/sync-local.js --full    -> rebuild everything
// Prints one JSON line per step so the app can show progress.
// "--info": print what the current copy holds, then stop (used by the app to show "data as of").
if (process.argv.includes("--info")) {
  process.removeAllListeners("warning");
  const { DatabaseSync } = await import("node:sqlite");
  const fsI = await import("node:fs"); const pathI = await import("node:path"); const { fileURLToPath: f2p } = await import("node:url");
  const { createRequire } = await import("node:module");
  const file = process.env.VAANI_LOCAL_DB || createRequire(import.meta.url)("../src/company.cjs").data("local.sqlite");
  if (!fsI.existsSync(file)) { console.log(JSON.stringify({ exists: false })); process.exit(0); }
  const d = new DatabaseSync(file, { readOnly: true });
  const m = Object.fromEntries(d.prepare("SELECT k, v FROM meta").all().map((r) => [r.k, r.v]));
  console.log(JSON.stringify({ exists: true, ...m })); process.exit(0);
}
process.env.MSSQL_MAX_ROWS = "3000000";
process.env.MSSQL_QUERY_TIMEOUT_SECONDS = process.env.MSSQL_QUERY_TIMEOUT_SECONDS || "600";
process.removeAllListeners("warning");
const path = await import("node:path");
const fs = await import("node:fs");
const { fileURLToPath } = await import("node:url");
const { DatabaseSync } = await import("node:sqlite");
const { runReadOnly } = await import("../src/db.js");
const { KEPT, LINE } = await import("../src/golden.js");
const { FACT, META, finishCopy } = await import("../src/copy-schema.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createRequire } = await import("node:module");
const pack = createRequire(import.meta.url)("../src/company.cjs");
if (!pack.live) { console.log(JSON.stringify({ step: "skipped", reason: `${pack.company.name} has no live database to copy from.` })); process.exit(0); }
const FILE = process.env.VAANI_LOCAL_DB || pack.data("local.sqlite"); // this company's copy only
const START = "2025-04-01"; // last financial year onwards: enough for year-on-year and 12-month customer history
const say = (o) => console.log(JSON.stringify(o));
const t0 = Date.now();

fs.mkdirSync(path.dirname(FILE), { recursive: true });
// One refresh at a time: a second one (the app's morning refresh during a full rebuild, say) waits for the next run.
const LOCK = FILE + ".lock";
try { const fd = fs.openSync(LOCK, "wx"); fs.writeSync(fd, String(process.pid)); fs.closeSync(fd); }
catch {
  const holder = Number(fs.readFileSync(LOCK, "utf8")) || 0;
  let alive = false; try { process.kill(holder, 0); alive = true; } catch {}
  if (alive) { say({ step: "skipped", reason: `another refresh (process ${holder}) is already running` }); process.exit(0); }
  fs.writeFileSync(LOCK, String(process.pid)); // left behind by a refresh that was stopped
}
process.on("exit", () => { try { if (Number(fs.readFileSync(LOCK, "utf8")) === process.pid) fs.rmSync(LOCK); } catch {} });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(1)); // still releases the lock
const tmp = FILE + ".building";
const full = process.argv.includes("--full") || !fs.existsSync(FILE);
if (full) { fs.rmSync(tmp, { force: true }); } else { fs.copyFileSync(FILE, tmp); }
const db = new DatabaseSync(tmp);
db.exec(`PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
  ${FACT}; ${META};`);

// Months to pull: everything on a full build, otherwise the last two months (late edits land there).
const today = new Date(); const months = [];
const first = full ? new Date(START + "T00:00:00Z") : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
for (let m = new Date(first); m <= today; m.setUTCMonth(m.getUTCMonth() + 1)) months.push(m.toISOString().slice(0, 10));
// Copies made before free quantity was added get the column now; a --full rebuild fills it for every month.
for (const col of ["fq", "qn"]) if (!db.prepare("PRAGMA table_info(fact)").all().some((c) => c.name === col)) db.exec(`ALTER TABLE fact ADD COLUMN ${col} REAL`);
say({ step: "start", full, months: months.length, file: FILE });

const ins = db.prepare("INSERT INTO fact (d, b, c, p, t, o, q, r, rp, np, fq, qn) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
for (const m of months) {
  const from = m.replace(/-/g, "");
  const next = new Date(m + "T00:00:00Z"); next.setUTCMonth(next.getUTCMonth() + 1);
  const to = next.toISOString().slice(0, 10).replace(/-/g, "");
  const t = Date.now();
  const r = await runReadOnly(`
    SELECT CONVERT(int, CONVERT(char(8), s.BillingDate, 112)) AS d, s.BranchCode AS b, s.CustomerCode AS c, s.ProductCode AS p, s.TsoId AS t, s.SalesOrg AS o,
           SUM(${LINE.quantity}) AS q, SUM(${LINE.revenue}) AS r,
           SUM(CASE WHEN s.SaleQuantity > 0 THEN ${LINE.revenue} ELSE 0 END) AS rp,
           SUM(CASE WHEN s.SaleQuantity > 0 THEN 1 ELSE 0 END) AS np, SUM(${LINE.free}) AS fq, SUM(${LINE.quantityRaw}) AS qn
    FROM dbo.Sales_Transactions_Detail s
    LEFT JOIN dbo.PB_Product_Master p ON p.Product_Code = s.ProductCode
    WHERE s.BillingDate >= @f AND s.BillingDate < @t AND s.BillingDate <= GETDATE() AND ${KEPT}
    GROUP BY CONVERT(int, CONVERT(char(8), s.BillingDate, 112)), s.BranchCode, s.CustomerCode, s.ProductCode, s.TsoId, s.SalesOrg`,
    { params: { f: from, t: to }, maxRows: 3000000 });
  db.exec("BEGIN");
  db.prepare("DELETE FROM fact WHERE d >= ? AND d < ?").run(Number(from), Number(to));
  for (const x of r.rows) ins.run(x.d, x.b, x.c, x.p, x.t, x.o, Number(x.q ?? 0), x.r == null ? null : Number(x.r), Number(x.rp ?? 0), x.np, Number(x.fq ?? 0), Number(x.qn ?? 0));
  db.exec("COMMIT");
  say({ step: "month", month: m.slice(0, 7), rows: r.rowCount, ms: Date.now() - t });
}

// Look-up lists: names, channels, segments and regions as they are today (like the live answers).
const dims = {
  product: ["SELECT Product_Code AS code, MAX(Product_Description_With_Code) AS name, MAX(Business_Segment) AS segment, MAX(Product_Category) AS category, MAX(Budget_Category) AS bcat FROM dbo.PB_Product_Master GROUP BY Product_Code", "code TEXT PRIMARY KEY, name TEXT, segment TEXT, category TEXT, bcat TEXT"],
  // Planning targets (SalesTargetsFY27): by sales office (= branch code), channel number, budget category and month.
  target: ["SELECT Year * 100 + Month AS ym, Sales_Office AS office, CAST(Channel AS varchar(5)) AS channel, Division AS division, Budget_Category AS bcat, SUM(CAST(Quantity AS bigint)) AS qty, SUM(Value) AS value, COUNT(*) AS n FROM dbo.SalesTargetsFY27 GROUP BY Year * 100 + Month, Sales_Office, Channel, Division, Budget_Category", "ym INTEGER, office TEXT, channel TEXT, division TEXT, bcat TEXT, qty REAL, value REAL, n INTEGER"],
  // Budget (BUDGET_WIP): national, by channel and product, domestic only. The loader writes the month number into
  // the day (2026-04-04 = April; 2026-01-11 = November), so the month is the day of the date.
  budget: ["SELECT YEAR([Month]) * 100 + DAY([Month]) AS ym, Channel AS channel, [Product Code] AS product, [Type of Sale] AS tos, SUM(BudgetQty) AS qty, SUM(Budget_Free_Qty) AS free, SUM(SalesRevenue) AS value, COUNT(*) AS n FROM dbo.BUDGET_WIP WHERE [Sales Org] = 'DOM' GROUP BY YEAR([Month]) * 100 + DAY([Month]), Channel, [Product Code], [Type of Sale]", "ym INTEGER, channel TEXT, product TEXT, tos TEXT, qty REAL, free REAL, value REAL, n INTEGER"],
  customer: ["SELECT CAST(BillToParty AS varchar(20)) AS code, MAX(BillToPartyName) AS name, MAX(Channel) AS channel, COUNT(*) AS n FROM dbo.PB_Customer_Master GROUP BY CAST(BillToParty AS varchar(20))", "code TEXT PRIMARY KEY, name TEXT, channel TEXT, n INTEGER"],
  branch: ["SELECT [Branch Code] AS code, MAX([Branch Name]) AS name, MAX(Region) AS region, COUNT(*) AS n FROM dbo.[Branch (MIS)] GROUP BY [Branch Code]", "code TEXT PRIMARY KEY, name TEXT, region TEXT, n INTEGER"],
};
for (const [name, [sql, cols]] of Object.entries(dims)) {
  const r = await runReadOnly(sql, { maxRows: 3000000 });
  db.exec(`DROP TABLE IF EXISTS ${name}; CREATE TABLE ${name} (${cols});`);
  const keys = cols.split(",").map((c) => c.trim().split(" ")[0]);
  const st = db.prepare(`INSERT INTO ${name} VALUES (${keys.map(() => "?").join(",")})`);
  db.exec("BEGIN"); for (const x of r.rows) st.run(...keys.map((k) => (x[k] == null ? null : typeof x[k] === "number" ? x[k] : String(x[k])))); db.exec("COMMIT");
  const dup = keys.includes("n") && !["target", "budget"].includes(name) ? db.prepare(`SELECT COUNT(*) AS k FROM ${name} WHERE n > 1`).get().k : 0;
  say({ step: "list", name, rows: r.rowCount, codes_with_duplicates: dup });
}

// The budget's months must be the 12 months of a financial year; a different date layout would break the mapping above.
{ const bm = db.prepare("SELECT ym, COUNT(*) AS n FROM budget GROUP BY ym ORDER BY ym").all(); say({ step: "budget", months: bm.map((x) => x.ym), ok: bm.length === 12 && bm.every((x) => x.ym % 100 >= 1 && x.ym % 100 <= 12) }); }

finishCopy(db); // the joined view and the pre-summed table (shared with the demo copy)
const asOf = db.prepare("SELECT MAX(d) AS d FROM fact").get().d;
const iso = (n) => `${String(n).slice(0, 4)}-${String(n).slice(4, 6)}-${String(n).slice(6, 8)}`;
const setMeta = db.prepare("INSERT OR REPLACE INTO meta VALUES (?, ?)");
setMeta.run("synced_at", new Date().toISOString());
setMeta.run("data_as_of", iso(asOf));
setMeta.run("from", START);
const counts = { fact: db.prepare("SELECT COUNT(*) AS n FROM fact").get().n, cube: db.prepare("SELECT COUNT(*) AS n FROM cube").get().n };
db.close();
fs.renameSync(tmp, FILE); // swap in the new copy only when it is complete
say({ step: "done", data_as_of: iso(asOf), ...counts, mb: Math.round(fs.statSync(FILE).size / 1e6), seconds: Math.round((Date.now() - t0) / 1000) });
process.exit(0);
