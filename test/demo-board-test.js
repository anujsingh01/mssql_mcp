// The demo task board end to end, with the made-up organisation: who should do it, create, no duplicates, done with an
// email to the assigner, and late-task reminders (owner, then assigner, then department head). No email is sent here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.VAANI_COMPANY ||= "ttk-prestige"; process.env.VAANI_TASKS = "demo"; delete process.env.VAANI_DEMO_MAILTO;
process.env.VAANI_DEMO_BOARD_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vaani-board-")), "board.json");
process.env.MSSQL_AUDIT_FILE = path.join(path.dirname(process.env.VAANI_DEMO_BOARD_FILE), "audit.jsonl");
const { loadKey } = await import("../src/keys.js");
const { registerTasks } = await import("../src/tasks.js");
const { registerOrg } = await import("../src/demo-board.js");
const h = {}, srv = { registerTool: (n, _d, fn) => { h[n] = fn; } };
registerOrg(srv, loadKey("sales-head")); registerTasks(srv, loadKey("sales-head"));
const J = async (n, a) => { const r = await h[n](a); if (r.isError) return { error: r.content[0].text }; return JSON.parse(r.content[0].text); };
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`   FAIL  ${name}${detail ? "  — " + detail : ""}`); } };

check("The demo board offers the same task tools as Voice to Tick, plus late checks and the org tools",
  ["find_people", "create_task", "find_tasks", "add_task_note", "update_task", "check_late_tasks", "org_chart", "suggest_owner"].every((n) => h[n]));
const s = await J("suggest_owner", { task: "Check why Jaipur dealer orders dropped this month" });
check("suggest_owner proposes the Jaipur branch manager, with a reason", s.suggestions[0].name === "Vikram Singh" && s.demo === true, JSON.stringify(s.suggestions[0]));
const c = await J("create_task", { title: "Check why Jaipur dealer orders dropped", owner_id: s.suggestions[0].id, due: "2026-12-10", detail: "Jaipur orders fell 18% this month." });
check("A task is created on the demo board, assigned by the signed-in person (Head of Sales → Arjun Mehta)", c.created && c.task.owner === "Vikram Singh" && c.task.assigned_by === "Arjun Mehta" && /DEMO/.test(c.note), JSON.stringify(c));
const again = await J("create_task", { title: "Check why Jaipur dealer orders dropped", owner_id: "bm-jaipur", due: "2026-12-10" });
check("Saying the same request again does not make a second task", again.already === true && again.task.id === c.task.id);
const bad = await J("create_task", { title: "Something", owner_id: "nobody", due: "2026-12-10" });
check("An unknown owner is refused", /not in the organisation/.test(bad.error || ""));
const f = await J("find_tasks", { owner: "Vikram" });
check("The task is found by its owner's name", f.total === 1 && f.tasks[0].id === c.task.id, JSON.stringify(f).slice(0, 300));
const done = await J("update_task", { task_id: c.task.id, status: "done", note: "Two dealers were on credit hold; released today." });
check("Marking it done prepares an email to the person who assigned it, with the owner's note", done.task.status === "done" && done.email && /Arjun Mehta/.test(done.email.meant_for) && done.email.sent === false, JSON.stringify(done.email));
const board = JSON.parse(fs.readFileSync(process.env.VAANI_DEMO_BOARD_FILE, "utf8"));
check("Without a demo inbox nothing is sent, but the email is kept in the outbox", board.outbox.length === 1 && board.outbox[0].sent === false && /^Done:/.test(board.outbox[0].subject));
// Late tasks: owner on the due day, assigner after 2 days, department head after 5.
const late = await J("create_task", { title: "Send the South recovery plan", owner_id: "rh-south", due: "2026-12-05" });
let r = await J("check_late_tasks", { as_of: "2026-12-05" });
check("On the due day only the owner is reminded", r.reminders.length === 1 && /Priya Nair \(owner\)/.test(r.reminders[0].told), JSON.stringify(r.reminders));
r = await J("check_late_tasks", { as_of: "2026-12-05" });
check("A reminder is never sent twice", r.reminders.length === 0);
r = await J("check_late_tasks", { as_of: "2026-12-07" });
check("Two days late, the person who assigned it is told", r.reminders.length === 1 && /Arjun Mehta \(who assigned it\)/.test(r.reminders[0].told), JSON.stringify(r.reminders));
r = await J("check_late_tasks", { as_of: "2026-12-11" });
check("Six days late, the department head is told", r.reminders.length === 1 && /department head/.test(r.reminders[0].told), JSON.stringify(r.reminders));
const many = await Promise.all(["Call dealer A in Pune", "Call dealer B in Pune", "Call dealer C in Pune", "Call dealer D in Pune"].map((title) => J("create_task", { title, owner_id: "bm-pune", due: "2026-12-12" })));
const ids = many.map((m) => m.task?.id);
const saved = JSON.parse(fs.readFileSync(process.env.VAANI_DEMO_BOARD_FILE, "utf8")).tasks.filter((t) => t.owner_id === "bm-pune");
check("Four tasks created at the same moment are all kept, each with its own number", saved.length === 4 && new Set(ids).size === 4, `${ids} / saved ${saved.length}`);
{ const { lateFor } = await import("../src/demo-board.js");
  const mine = lateFor("sales-head", "2026-12-20").map((t) => t.title);
  check("The heads-up sees late tasks the person assigned or their team owns", mine.includes("Send the South recovery plan"), JSON.stringify(mine));
  check("…and nothing for someone unrelated", lateFor("service", "2026-12-20").length === 0); }
const chart = await J("org_chart", { department: "finance" });
check("The org chart lists a department's people with their manager", chart.people.some((l) => /Meena Pillai .*reports to Suresh Iyer/.test(l)));
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
