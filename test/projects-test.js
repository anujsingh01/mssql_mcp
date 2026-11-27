// The handoff brief's acceptance cases, at tool level, on the made-up project data.
// Usage: node test/projects-test.js   (uses a throwaway copy of the demo projects; the sales question needs the morning copy)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const server = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "src/server.js");
const STATE = path.join(os.tmpdir(), `vaani-projects-test-${process.pid}.json`);
const writes = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")).writes.length : 0);
const taskCount = (pid) => JSON.parse(fs.readFileSync(STATE, "utf8")).projects.find((p) => p.id === pid).tasks.length;
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const connect = async (k, extra = {}) => { const c = new Client({ name: "proj", version: "1" }); await c.connect(new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: k, VAANI_PROJECTS_STATE: STATE, VAANI_LOCAL_ONLY: "1", ...extra } })); return c; };
const call = async (c, n, a = {}) => { const r = await c.callTool({ name: n, arguments: a }, undefined, { timeout: 120000 }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return { error: t }; } };

const ceo = await connect("owner");
// 1. Analytics only: a sales question writes nothing to the project system.
await call(ceo, "project_tasks", { project: "Procurement Follow-ups" }); // creates the throwaway copy
const w0 = writes();
const sales = await call(ceo, "sales_summary", { period: "MTD" });
check("Analytics only: sales answer has period, unit and amount; zero project writes", !!sales.answer?.domestic_revenue?.this_period?.crore && !!sales.receipt?.this_period && writes() === w0, `₹${sales.answer?.domestic_revenue?.this_period?.crore} Cr, ${sales.receipt?.this_period}`);

// 3. Missing or conflicting evidence.
const ji = await call(ceo, "project_evidence", { project: "Jaipur Installation" });
check("Jaipur: overdue milestone and blocked task waiting for material are reported", ji.answer?.overdue_milestones?.length === 1 && ji.answer.open_tasks[0]?.waiting_for === "material", `${ji.answer?.overdue_milestones?.[0]?.days_late} days late, ${ji.answer?.open_tasks?.[0]?.material}`);
check("Missing evidence: no delay reason and no dispatch date are named as gaps", ji.answer?.missing?.some((g) => /No documented reason/.test(g)) && ji.answer.missing.some((g) => /no dispatch date/.test(g)), ji.answer?.missing?.join(" | "));
const pu = await call(ceo, "project_evidence", { project: "Pune" });
check("Conflicting evidence: two delivery dates that disagree are explained", pu.answer?.conflicting?.length === 1, pu.answer?.conflicting?.[0]?.slice(0, 120));

// 4. Ambiguous assignee: two active Nehas, one clarification, nothing written.
const w1 = writes();
const nehas = await call(ceo, "find_project_member", { project: "Procurement Follow-ups", name: "Neha" });
check("Ambiguous assignee: two active Nehas with distinguishing details; former Neha excluded; no write", nehas.answer?.matches?.length === 2 && /ask which one/.test(nehas.answer.note) && writes() === w1, nehas.answer?.matches?.map((m) => `${m.name} (${m.role})`).join(", "));

// 2. Cross-project action: exactly one task in Procurement Follow-ups, for the intended Neha; Jaipur unchanged.
const jiBefore = taskCount("JI"), pfBefore = taskCount("PF");
const neha = nehas.answer.matches.find((m) => m.name === "Neha Sharma");
const made = await call(ceo, "create_project_task", { destination: "Procurement Follow-ups", assignee_id: neha.id, title: "Confirm dispatch date for Jaipur material MAT-4471", source_project: "Jaipur Installation", source_ref: "JI-12 / MAT-4471" });
const again = await call(ceo, "create_project_task", { destination: "Procurement Follow-ups", assignee_id: neha.id, title: "Confirm dispatch date for Jaipur material MAT-4471", source_project: "Jaipur Installation", source_ref: "JI-12 / MAT-4471" });
check("Cross-project action: one task in Procurement Follow-ups for Neha Sharma, with source kept", made.answer?.task_id === "PF-104" && made.answer.assignee === "Neha Sharma" && made.answer.source?.project === "Jaipur Installation" && taskCount("PF") === pfBefore + 1, `${made.answer?.task_id} ${made.answer?.link}`);
check("Repeating the instruction returns the same task; Jaipur keeps its records", again.answer?.task_id === made.answer?.task_id && again.answer.already_existed && taskCount("PF") === pfBefore + 1 && taskCount("JI") === jiBefore);
const under = await call(ceo, "project_tasks", { project: "Procurement Follow-ups", assignee: "Neha Sharma" });
check("The CEO sees the task under Neha in Procurement Follow-ups", under.answer?.tasks?.some((t) => t.id === made.answer.task_id));

// 5. Insufficient access: a manager who can read Jaipur but cannot write to Procurement.
const mgr = await connect("region-south");
const read = await call(mgr, "project_evidence", { project: "Jaipur Installation" });
const pfNow = taskCount("PF");
const denied = await call(mgr, "create_project_task", { destination: "Procurement Follow-ups", assignee_id: neha.id, title: "Chase Jaipur dispatch date" });
check("Insufficient access: manager reads Jaipur, is refused in Procurement with a reason; nothing created", !!read.answer && denied.blocked === true && taskCount("PF") === pfNow, denied.reason);
const fin = await connect("finance");
const none = await call(fin, "project_evidence", { project: "Jaipur Installation" });
check("No inaccessible data is exposed to someone outside the project", none.blocked === true && !JSON.stringify(none).includes("MAT-4471"), none.reason);

// 6. Uncertain write / reconnect: the answer is lost after a successful create; reconcile, never duplicate.
const flaky = await connect("owner", { VAANI_FIXTURE_TIMEOUT_AFTER_WRITE: "1" });
const pf0 = taskCount("PF");
const t1 = await call(flaky, "create_project_task", { destination: "Procurement Follow-ups", assignee_id: "u-neha-g", title: "Check Jaipur hob supplier capacity" });
const t2 = await call(ceo, "create_project_task", { destination: "Procurement Follow-ups", assignee_id: "u-neha-g", title: "Check Jaipur hob supplier capacity" });
check("Uncertain write: timeout after create is reconciled; the repeat returns the same task; one task total", t1.answer?.confirmed_after_reconnect === true && t2.answer?.task_id === t1.answer?.task_id && taskCount("PF") === pf0 + 1, `${t1.answer?.task_id}`);

// Move or copy is asked, not guessed.
const ask = await call(ceo, "reassign_project_task", { task_id: "JI-12", assignee_id: "u-rohit", destination: "Procurement Follow-ups" });
check("Reassigning to another project asks 'move or copy?' when unclear", ask.answer?.status === "needs_clarification", ask.answer?.question);

console.log(`\n${pass} passed, ${fail} failed`);
for (const c of [ceo, mgr, fin, flaky]) await c.close();
fs.rmSync(STATE, { force: true });
process.exit(fail ? 1 : 0);
