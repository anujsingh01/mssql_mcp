// Wall 1: companies stay apart. Runs TTK Prestige and the made-up Northwind Kitchens (demo) side by side and tries
// to cross between them. Usage: node test/tenancy-test.js   (needs both copies; builds the demo copy if missing)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = path.join(root, "src/server.js");
const dataOf = (id, f) => path.join(root, "data/companies", id, f);
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
if (!fs.existsSync(dataOf("northwind-demo", "local.sqlite"))) execFileSync(process.execPath, ["scripts/make-demo-copy.js"], { cwd: root, env: { ...process.env, VAANI_COMPANY: "northwind-demo" } });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vaani-tenancy-"));
const connect = async (company, key, extra = {}) => {
  const c = new Client({ name: "tenancy", version: "1" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [server], cwd: root,
    env: { ...process.env, VAANI_COMPANY: company, MSSQL_KEY: key, VAANI_LOCAL_ONLY: "1", MSSQL_AUDIT_FILE: path.join(tmp, `${company}-audit.jsonl`), VAANI_PROJECTS_STATE: path.join(tmp, `${company}-projects.json`), ...extra } }));
  return c;
};
const call = async (c, n, a = {}) => { const r = await c.callTool({ name: n, arguments: a }, undefined, { timeout: 120000 }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return { error: t }; } };
const startFails = (company, key) => { try { execFileSync(process.execPath, ["-e", `process.env.MSSQL_KEY=${JSON.stringify(key)}; await import(${JSON.stringify(path.join(root, "src/keys.js"))}).then(m => m.loadKey())`, "--input-type=module"], { cwd: root, env: { ...process.env, VAANI_COMPANY: company }, stdio: "pipe" }); return ""; } catch (e) { return String(e.stderr); } };

// The register
const reg = JSON.parse(execFileSync(process.execPath, ["-e", "console.log(JSON.stringify(require('./src/company.cjs').listCompanies()))"], { cwd: root }).toString());
check("The company register lists both companies", reg.some((c) => c.id === "ttk-prestige") && reg.some((c) => c.id === "northwind-demo"), reg.map((c) => c.name).join(", "));

// Same key name, different company, different data
const ttk = await connect("ttk-prestige", "owner"), nw = await connect("northwind-demo", "owner");
const a = await call(ttk, "sales_summary", { period: "YTD" }), b = await call(nw, "sales_summary", { period: "YTD" });
check("The same key name in two companies sees two different companies' numbers", a.answer?.domestic_revenue?.this_period?.crore > 1000 && b.answer?.domestic_revenue?.this_period?.crore < 100, `TTK ₹${a.answer?.domestic_revenue?.this_period?.crore} Cr, Northwind ₹${b.answer?.domestic_revenue?.this_period?.crore} Cr`);
const nwBranches = await call(nw, "branch_rank", { period: "YTD", measure: "revenue" });
const seen = JSON.stringify(nwBranches);
check("Northwind's owner sees only Northwind's branches, never TTK's", /Northgate/.test(seen) && !/Chennai|Bangalore|Hyderabad/.test(seen));
const ttkSeen = JSON.stringify(await call(ttk, "branch_rank", { period: "YTD", measure: "revenue" }));
check("TTK's owner never sees Northwind's branches", /Chennai/.test(ttkSeen) && !/Northgate|Riverside|Hilltop/.test(ttkSeen));

// Keys belong to one company
check("A TTK key cannot start a Northwind server", /Unknown key "branch-chennai"/.test(startFails("northwind-demo", "branch-chennai")));
check("A Northwind key cannot start a TTK server", /Unknown key "branch-northgate"/.test(startFails("ttk-prestige", "branch-northgate")));

// Inside Northwind, wall 2 still holds
const pune = await connect("northwind-demo", "branch-northgate");
check("Inside Northwind, the Northgate manager is refused Hilltop", /outside|only/.test(JSON.stringify(await call(pune, "sales_summary", { period: "YTD", branch: "Hilltop" }))));

// No live database: Northwind is never given TTK's connection
const sqlTry = await call(nw, "run_query", { sql: "SELECT TOP 1 [Branch Name] FROM dbo.[Branch (MIS)]" });
check("Northwind has no live database: free SQL is refused, TTK's database is never reached", /no live database/.test(JSON.stringify(sqlTry)), JSON.stringify(sqlTry).slice(0, 110));

// Projects and memory
const pj = await call(nw, "project_evidence", { project: "Jaipur Installation" });
check("Northwind cannot open TTK's projects", /No project called/.test(JSON.stringify(pj)));
const own = await call(nw, "project_evidence", { project: "Hilltop Showroom" });
check("Northwind sees its own made-up project", own.answer?.overdue_milestones !== undefined);
const rules = (company) => execFileSync(process.execPath, ["-e", "console.log(require('./brain/rules.cjs').rules({label:'Owner',scope:'all'},null))"], { cwd: root, env: { ...process.env, VAANI_COMPANY: company } }).toString();
const rt = rules("ttk-prestige"), rn = rules("northwind-demo");
check("The AI's instructions carry each company's own name and memory, never the other's", rt.includes("TTK Prestige") && rt.includes("Diwali") && rn.includes("Northwind") && rn.includes("Onam") && !rn.includes("TTK") && !rn.includes("Diwali"));

// Storage
for (const c of [ttk, nw, pune]) await c.close();
const audN = fs.readFileSync(path.join(tmp, "northwind-demo-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const audT = fs.readFileSync(path.join(tmp, "ttk-prestige-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
check("Each company's audit log holds only its own calls, each marked with its company", audN.every((e) => e.company === "northwind-demo") && audT.every((e) => e.company === "ttk-prestige"), `${audN.length} Northwind, ${audT.length} TTK entries`);
const paths = (company) => JSON.parse(execFileSync(process.execPath, ["-e", "const p=require('./src/company.cjs'); console.log(JSON.stringify(['local.sqlite','audit.jsonl','cases.sqlite','projects-state.json'].map(f=>p.data(f))))"], { cwd: root, env: { ...process.env, VAANI_COMPANY: company } }).toString());
const pt = paths("ttk-prestige"), pn = paths("northwind-demo");
check("Every stored file has a separate place per company", pt.every((p, i) => p !== pn[i] && p.includes("/ttk-prestige/") && pn[i].includes("/northwind-demo/")));

// Department agents: cases and fingerprints are per company
const caseRun = (company) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
  const { createRuntime } = await import(${JSON.stringify(path.join(root, "agents/runtime.js"))});
  const { openStore } = await import(${JSON.stringify(path.join(root, "agents/store.js"))});
  const { createSource } = await import(${JSON.stringify(path.join(root, "agents/source.js"))});
  const rt = createRuntime({ store: openStore(${JSON.stringify(path.join(tmp, "x"))} + "-" + process.env.VAANI_COMPANY + ".sqlite"), source: createSource(${JSON.stringify(path.join(tmp, "y"))} + "-" + process.env.VAANI_COMPANY + ".json") });
  const inv = rt.source.overdueInvoices();
  console.log(JSON.stringify({ invoices: inv, other: rt.source.invoice(process.env.VAANI_COMPANY === "ttk-prestige" ? "NW-P-11" : "INV-C-104") }));`], { cwd: root, env: { ...process.env, VAANI_COMPANY: company } }).toString());
const ct = caseRun("ttk-prestige"), cn = caseRun("northwind-demo");
check("Department agents see only their own company's invoices", ct.invoices.includes("INV-C-104") && !ct.invoices.some((i) => i.startsWith("NW-")) && cn.invoices.every((i) => i.startsWith("NW-")) && ct.other === null && cn.other === null, `TTK ${ct.invoices.length}, Northwind ${cn.invoices.length}`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
