// Checks Vaani's Voice to Tick task tools against the Voice to Tick demo server on this Mac.
// Usage: node test/tasks-test.js   (needs the demo server running: npm run demo in the Minutes project)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const server = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "src/server.js");
const BASE = process.env.VTT_URL || "http://127.0.0.1:8787";
const L = JSON.parse(fs.readFileSync(path.join(os.homedir(), "Documents/claude/Minutes/.demo/login.json"), "utf8")); // the demo's own test login
const s = await (await fetch(BASE + "/v1/auth/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: L.email, password: L.password, deviceName: "Vaani test" }) })).json();
const H = { "content-type": "application/json", authorization: "Bearer " + s.token };
// Two made-up people called Ravi, so the "which Ravi?" case can be tested. Sending them again finds the first copy.
await fetch(BASE + "/v1/sync/push", { method: "POST", headers: H, body: JSON.stringify({ ops: [
  { op: "person", ref: "p:1", key: "vaani-demo-people0:p:1", id: null, set: { name: "Ravi Kumar", email: "ravi.kumar@example.com", title: "Sales representative, B01", department: "Sales" } },
  { op: "person", ref: "p:2", key: "vaani-demo-people0:p:2", id: null, set: { name: "Ravi Shankar", email: "ravi.shankar@example.com", title: "Sales representative, B02", department: "Sales" } },
] }) });

let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const c = new Client({ name: "tasks", version: "1" });
await c.connect(new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: "branch-chennai", VTT_URL: BASE, VTT_TOKEN: s.token } }));
const call = async (n, a = {}) => { const r = await c.callTool({ name: n, arguments: a }, undefined, { timeout: 60000 }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return { error: t }; } };

const tools = (await c.listTools()).tools.map((t) => t.name);
check("task tools are available to the branch key", ["find_people", "create_task", "find_tasks", "add_task_note", "update_task"].every((t) => tools.includes(t)));
const ravis = await call("find_people", { name: "Ravi" });
check("two Ravis are found, so Vaani must ask which one", ravis.matches?.length === 2 && /ask the user/.test(ravis.note), (ravis.matches || []).map((x) => x.name).join(", "));
const rk = ravis.matches.find((x) => x.name === "Ravi Kumar");
const t1 = await call("create_task", { title: "Check why dealer G17 orders fell (12 to 7)", owner_id: rk.id, due: "2026-11-27", detail: "Branch B01, dealer G17. Orders fell from 12 in September to 7 in October." });
const t2 = await call("create_task", { title: "Check why dealer G42 orders fell (8 to 5)", owner_id: rk.id, due: "2026-11-27", detail: "Branch B01, dealer G42. Orders fell from 8 to 5. Shipment due 23 November not delivered." });
check("two tasks are created for Ravi Kumar", !!t1.task_id && !!t2.task_id && t1.task_id !== t2.task_id, `${t1.task_id?.slice(0, 8)} and ${t2.task_id?.slice(0, 8)}`);
const again = await call("create_task", { title: "Check why dealer G17 orders fell (12 to 7)", owner_id: rk.id, due: "2026-11-27", detail: "Branch B01, dealer G17." });
check("repeating the same request returns the same task, not a third one", again.task_id === t1.task_id, again.task_id?.slice(0, 8));
const note = await call("add_task_note", { task_id: t1.task_id, text: "Dealer G17 called back: waiting for a delayed shipment." });
check("a note is added to the G17 task", note.added === true);
const upd = await call("update_task", { task_id: t2.task_id, status: "doing" });
check("the G42 task is moved to in progress", upd.updated === true, upd.error || "");
const left = await call("find_tasks", { owner: "Ravi Kumar" });
const g17 = left.tasks?.find((x) => x.id === t1.task_id), g42 = left.tasks?.find((x) => x.id === t2.task_id);
check("'What is left on Ravi's cases?' shows both, with the note and status", left.total === 2 && g17?.notes.some((n) => /G17 called back/.test(n.text)) && g42?.status === "doing",
  left.tasks?.map((x) => `${x.title.slice(0, 26)}… ${x.status}, due ${x.due}`).join(" | "));
const g = await call("find_tasks", { text: "G17" });
check("tasks can be found by dealer code", g.total === 1, String(g.total));
console.log(`\n${pass} passed, ${fail} failed`);
await c.close(); process.exit(fail ? 1 : 0);
