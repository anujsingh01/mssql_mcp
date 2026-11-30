// Today: the checks that tell people what needs action, what to watch and what is going well, before they ask.
// Part 1 runs on a tiny made-up copy where the right answers are known. Part 2 runs every key of both companies
// on their real copies, and checks that nobody is told about anything outside their key.
// Usage: node test/today-test.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
process.removeAllListeners("warning");
const { DatabaseSync } = await import("node:sqlite");

let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };

// ---------- part 1: a made-up copy with known answers ----------
const file = path.join(os.tmpdir(), `vaani-today-${process.pid}.sqlite`);
fs.rmSync(file, { force: true });
process.env.VAANI_COMPANY = "northwind-demo";
process.env.VAANI_LOCAL_DB = file;
const { FACT, META, LISTS, finishCopy } = await import("../src/copy-schema.js");
{
  const db = new DatabaseSync(file);
  db.exec(`${FACT}; ${META};`);
  for (const [name, cols] of Object.entries(LISTS)) db.exec(`CREATE TABLE ${name} (${cols});`);
  db.exec(`INSERT INTO branch VALUES ('B1','Alpha','West',1),('B2','Beta','West',1);
    INSERT INTO product VALUES ('P1','Pan','COOKWARE','Pans','PANS');
    INSERT INTO customer VALUES ('C1','Steady Stores','Retail',1),('C2','Gone Quiet Traders','Retail',1),('C3','Moved Mart','Retail',1),('C3B','Moved Mart','Retail',1),('C4','Back Again Co','Retail',1),('C5','Tiny Shop','Retail',1);
    INSERT INTO meta VALUES ('data_as_of','2026-11-28'),('synced_at','${new Date().toISOString()}'),('from','2025-04-01');`);
  const ins = db.prepare("INSERT INTO fact VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  const day = (n) => { const d = new Date(Date.UTC(2026, 10, 28) - n * 86400000); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
  const sale = (c, b, n, r) => ins.run(day(n), b, c, "P1", "T1", "DOM", 10, r, r, 1, 0, 10);
  db.exec("BEGIN");
  for (let n = 1; n < 360; n += 5) sale("C1", "B1", n, 200000);              // orders every 5 days, still ordering
  for (let n = 45; n < 360; n += 5) sale("C2", "B1", n, 300000);             // ordered every 5 days, silent 45 days
  for (let n = 45; n < 360; n += 5) sale("C3", "B2", n, 250000);             // this code stopped 45 days ago...
  for (let n = 2; n < 45; n += 5) sale("C3B", "B2", n, 250000);              // ...because orders moved to its other code
  for (const n of [5, 100, 110, 120, 130, 140]) sale("C4", "B2", n, 400000); // a 95-day gap, then ordered 5 days ago
  for (let n = 45; n < 360; n += 5) sale("C5", "B1", n, 1000);               // quiet, but too small to bother anyone
  db.exec("COMMIT");
  finishCopy(db); db.close();
}
const { buildToday: build, DEFAULTS } = await import("../today/engine.js");
// These checks are about Vaani's shared limits, not the demo company's own (its pack has smaller ones).
const buildToday = (key, opts = {}) => build(key, { rules: DEFAULTS, ...opts });
const owner = { id: "owner", role: "owner", toolset: "sales" };
const t = buildToday(owner);
const all = [...t.action, ...t.watch, ...t.good];
const ids = all.map((f) => f.id);
check("A regular customer silent well past their own rhythm is an action for today", t.action.some((f) => f.id === "quiet:C2" && /45 days/.test(f.title) && /every 5 days/.test(f.detail)), t.action.map((f) => f.title).join(" | "));
check("A customer still ordering on rhythm is not raised", !ids.some((x) => x.includes("C1")));
check("A code whose orders moved to another code of the same business is not called quiet", !ids.some((x) => x === "quiet:C3" || x === "quiet:C3B"));
check("A customer who came back after a long gap is under Going well", t.good.some((f) => f.kind === "back" && /Back Again Co/.test(f.title)), t.good.map((f) => f.title).join(" | "));
check("A quiet customer too small to matter is left out", !ids.some((x) => x.includes("C5")));
check("Every finding says how it was counted and carries a question for Tell me more", all.length > 0 && all.every((f) => f.how && f.ask && f.title && f.detail));
check("The top line gives this month so far against last year", /This month so far: ₹/.test(t.headline?.text || ""), t.headline?.text);
const hidden = buildToday(owner, { hide: ["quiet:C2"] });
check("A finding marked Done or Not useful is not shown again", !hidden.action.some((f) => f.id === "quiet:C2"));
const alpha = buildToday({ id: "b", role: "branch", branches: ["Beta"], toolset: "sales" });
check("A branch key only hears about its own branch's customers", ![...alpha.action, ...alpha.watch].some((f) => f.id === "quiet:C2"), [...alpha.action, ...alpha.watch, ...alpha.good].map((f) => f.title).join(" | "));
check("Supply and service keys are told Today covers sales for now, not shown sales", !!buildToday({ id: "s", role: "department", toolset: "supply" }).unsupported);
// "Tell me more" about a customer: one history across every code of that business, within the key.
const { customerHistory } = await import("../src/local.js");
const h = customerHistory(owner, "Moved Mart", 12, "2026-11-28");
check("A customer's history adds up every code of that business", h.found && h.codes === 2 && h.days_since_last_order === 2, `${h.codes} codes, last order ${h.days_since_last_order} days ago`);
const g = customerHistory(owner, "Gone Quiet", 12, "2026-11-28");
check("The history's last order matches what Today said", g.days_since_last_order === 45 && g.usual_days_between_orders === 5 && g.months.length === 12);
const outside = customerHistory({ id: "b", role: "branch", branches: ["Beta"], toolset: "sales" }, "Gone Quiet", 12, "2026-11-28");
check("A branch key cannot see the history of another branch's customer", outside.found === false);
// Day by day: "how were sales yesterday?"
const { daily } = await import("../src/local.js");
const { windowsFrom } = await import("../src/golden.js");
const dd = daily(owner, {}, "revenue", 7, "2026-11-28", "2026-11-28");
const fri = dd.find((x) => x.date === "2026-11-27");
check("Daily sales give each of the last 7 days with its weekday", dd.length === 7 && dd[0].date === "2026-11-22" && fri?.weekday === "Friday" && fri.value === 200000, JSON.stringify(fri));
check("The day the copy was made is marked as still in progress, the others are not", !!dd.at(-1).in_progress && dd.slice(0, -1).every((x) => !x.in_progress));
check("A day compared with an empty day gets no percentage (no “+17,000%”)", fri.same_weekday_last_week === 0 && fri.vs_last_week_pct === null);
check("A branch key's daily sales hold only its own branch", daily({ id: "b", role: "branch", branches: ["Beta"], toolset: "sales" }, {}, "revenue", 7, "2026-11-28").find((x) => x.date === "2026-11-27").value === 0);
check("Period DAY is one day and WEEK the 7 days ending on it, each against last year", windowsFrom("DAY", "2026-11-27", "2026-11-28").this_period === "2026-11-27 to 2026-11-27" && windowsFrom("WEEK", undefined, "2026-11-28").this_period === "2026-11-22 to 2026-11-28" && windowsFrom("DAY", "2026-11-27", "2026-11-28").compared_with === "2025-11-27 to 2025-11-27");
fs.rmSync(file, { force: true });

// ---------- part 2: every key of both companies, on their real copies ----------
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (company, key) => {
  const env = { ...process.env, VAANI_COMPANY: company }; delete env.VAANI_LOCAL_DB;
  const t0 = Date.now();
  const out = execFileSync(process.execPath, [path.join(root, "scripts/today.js"), "--key", key], { env, encoding: "utf8", maxBuffer: 1e7 });
  return { ...JSON.parse(out), wall: Date.now() - t0 };
};
for (const company of ["northwind-demo", "ttk-prestige"]) {
  if (!fs.existsSync(path.join(root, "data/companies", company, "local.sqlite"))) { console.log(`SKIP  ${company}: no copy on this Mac`); continue; }
  const keys = JSON.parse(fs.readFileSync(path.join(root, "companies", company, "keys.json"), "utf8"));
  let ok = true, slow = 0, notes = [], leaks = [];
  for (const [id, k] of Object.entries(keys)) {
    const r = run(company, id);
    if (r.error) { ok = false; notes.push(`${id}: ${r.error}`); continue; }
    if (r.unsupported) continue;
    if (r.action.length > 3 || r.watch.length > 3 || r.good.length > 3) { ok = false; notes.push(`${id}: too many`); }
    slow = Math.max(slow, r.wall);
    const found = [...r.action, ...r.watch, ...r.good];
    if (k.role === "branch") for (const f of found) for (const b of f.branches || []) if (!k.branches.includes(b)) leaks.push(`${id} told about ${b}`);
    if (k.role === "scoped" && (k.channels || []).length) for (const f of found) { const m = f.id.match(/^pace:budget:channel:(.*?)(?::ahead|:behind)?$/); if (m && !k.channels.includes(m[1])) leaks.push(`${id} told about channel ${m[1]}`); }
    if (company === "ttk-prestige" && id === "finance") notes.push(`finance: ${r.action.length} actions, ${r.watch.length} to watch, ${r.good.length} going well`);
  }
  check(`${company}: every key gets a Today with at most 3 per group`, ok, notes.join("; "));
  check(`${company}: nobody is told about a branch or channel outside their key`, !leaks.length, leaks.slice(0, 3).join("; "));
  check(`${company}: the slowest key takes under 20 seconds`, slow < 20000, `${(slow / 1000).toFixed(1)} s`);
}

// ---------- shared code stays free of any one company ----------
const shared = fs.readFileSync(path.join(root, "today/engine.js"), "utf8");
check("The shared checks name no company, customer, branch or channel", !/TTK|Prestige|Flipkart|Chennai|Northwind|E-Comm|ARD\b|dealer/i.test(shared));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
