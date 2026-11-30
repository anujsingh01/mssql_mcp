// Today's Follow up and Assign go through the Sales department agent: the person's choice becomes a proposal, the
// standing rules decide (Auto, Review, Block), and every step is kept. Uses a throwaway case store; nothing is sent.
// Usage: node test/today-actions-test.js
import os from "node:os";
import path from "node:path";
import { createRuntime } from "../agents/runtime.js";
import { openStore } from "../agents/store.js";
import { createLiveSource } from "../agents/source.js";

let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const people = [
  { id: "owner", name: "Owner", role: "owner", branches: ["*"] },
  { id: "branch-chennai", name: "Chennai branch manager", role: "branch", branches: ["Chennai"] },
  { id: "admin", name: "Policy admin", role: "policy_admin", branches: ["*"] },
];
const rt = createRuntime({ store: openStore(path.join(os.tmpdir(), `vaani-today-actions-${process.pid}.sqlite`)), source: createLiveSource(people) });
const me = people[0], finding = { id: "quiet:G17", title: "Moonstone hasn't ordered for 40 days", detail: "Usually every 12 days.", how: "From the morning copy." };
const ask = (actor, action, args, branch = "all", day = "2026-12-01", fid = finding.id) => rt.request({ department: "sales", record: { type: "today_finding", id: `${actor.id}:${fid}`, branch },
  actor, action, args, reason: "asked from Today", evidence: { finding }, eventId: `TODAY-${day}-${actor.id}-${finding.id}-${action}-${JSON.stringify(args)}` });

check("The Sales charter loads from the company pack", rt.charters.sales?.proposed_actions.includes("create_internal_task"));

// Follow up
const f1 = ask(me, "schedule_recheck", { days: 3 });
check("Follow up is automatic under the starting rules", f1.ok && f1.proposal.mode === "auto" && f1.proposal.status === "ready", f1.proposal?.reason);
check("What the person saw is kept as evidence on the case", f1.case.evidence.finding?.title === finding.title);
const x1 = rt.execute(f1.proposal.id, me);
check("It is carried out once, with a receipt", x1.executed && !!rt.store.one("SELECT 1 x FROM receipts WHERE proposal_id = ?", f1.proposal.id));
const w = rt.wait(f1.case.id, { on: "recheck:quiet:G17", reason: "Today", hours: 72, actor: me });
check("The case waits until the chosen day", w.status === "waiting" && Math.abs(Date.parse(w.due_at) - Date.now() - 72 * 3600e3) < 60e3);
const f2 = ask(me, "schedule_recheck", { days: 3 });
check("Pressing it again the same day does nothing new", f2.duplicate !== false && (f2.repeated || f2.proposal.id === f1.proposal.id), JSON.stringify({ repeated: f2.repeated }));
check("Only one follow-up proposal exists", rt.store.one("SELECT COUNT(*) n FROM proposals WHERE action = 'schedule_recheck'").n === 1);
check("Open cases are found per finding", rt.openFor("sales", "today_finding", [`owner:${finding.id}`, "owner:nothing"])[`owner:${finding.id}`]?.id === f1.case.id);

// Assign
const task = { title: finding.title, owner_id: "p-1", owner_name: "Ravi", due: "2026-12-04", detail: finding.detail };
const a1 = ask(me, "create_internal_task", task);
check("Assign is automatic under the starting rules", a1.ok && a1.proposal.status === "ready");
const ax = rt.execute(a1.proposal.id, me, { done: { ref: "vtt-task-123" } });
check("The task's reference from Voice to Tick is kept on the receipt", ax.executed && ax.ref === "vtt-task-123");
check("Assigning keeps the follow-up that was already waiting", rt.getCase(f1.case.id).status === "waiting");
const a2 = ask(me, "create_internal_task", task, "all", "2026-12-02");
check("The same task asked again (even another day) is not made twice", a2.repeated === true && a2.proposal.status === "executed");

// Scope
const b = people[1];
const s1 = ask(b, "schedule_recheck", { days: 1 }, "Chennai");
check("A branch manager can follow up inside their branch", s1.ok && s1.proposal.status === "ready");
const s2 = ask(b, "schedule_recheck", { days: 7 }, "all", "2026-12-01", "pace:budget");
check("A branch manager cannot act outside their branch", !s2.ok || s2.proposal?.status === "blocked", s2.error || s2.proposal?.reason);

// Rules decide
rt.setRule({ adminId: "admin", agent: "sales", action: "create_internal_task", branches: "*", mode: "review", reason: "Managers check hand-offs this month" });
const r1 = ask(me, "create_internal_task", { ...task, owner_id: "p-2", owner_name: "Meena" });
check("When the rule says Review, it waits for a manager instead", r1.proposal.status === "pending_review" && r1.proposal.mode === "review");
rt.setRule({ adminId: "admin", agent: "sales", action: "schedule_recheck", branches: "*", mode: "block", reason: "Paused" });
const r2 = ask(me, "schedule_recheck", { days: 14 });
check("When the rule says Block, nothing happens and the reason is given", r2.proposal.status === "blocked" && /Paused/.test(r2.proposal.reason), r2.proposal.reason);
check("An action outside the charter is refused", ask(me, "send_payment_reminder", {}).ok === false);

// Done closes it
rt.close(f1.case.id, me, "Marked done");
check("Marking it done closes the follow-up", !rt.openFor("sales", "today_finding", [`owner:${finding.id}`])[`owner:${finding.id}`]);
check("Every step is in the case history", rt.history(f1.case.id).map((h) => h.what).join(",").includes("proposed") && rt.history(f1.case.id).some((h) => h.what === "closed"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
