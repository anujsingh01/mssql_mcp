// The department-agent framework's POC acceptance checks (page 6), on the made-up Finance and Service data.
// Usage: node test/agents-test.js   (uses throwaway copies; nothing real is read or sent)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRuntime, loadCharters } from "../agents/runtime.js";
import { openStore } from "../agents/store.js";
import { createSource } from "../agents/source.js";

const tmp = (n) => path.join(os.tmpdir(), `vaani-agents-${process.pid}-${n}`);
const DB = tmp("cases.sqlite"), SRC = tmp("source.json");
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const boot = () => createRuntime({ store: openStore(DB), source: createSource(SRC) });
let rt = boot();
const svc = rt.source.serviceIdentity(), person = (id) => rt.source.person(id);
const reminder = { decision: "propose", action: "send_payment_reminder", reason: "Overdue, no dispute" };
const event = (id, invoice, name = "morning_overdue_check") => ({ id, kind: "scheduled", name, department: "finance", record: { type: "invoice", id: invoice }, actor: svc });
const hours = (h) => rt.source.setClock(new Date(Date.parse(rt.source.now()) + h * 3600e3).toISOString());

// Charters
{
  const bad = fs.mkdtempSync(tmp("charters-"));
  fs.writeFileSync(path.join(bad, "x.json"), JSON.stringify({ id: "x", name: "X", goal: "g", triggers: ["t"], owner: { role: "Head" }, branches: ["Chennai"], read_tools: ["r"], proposed_actions: [] }));
  let err = ""; try { loadCharters(bad); } catch (e) { err = e.message; }
  check("Charter missing required fields is refused", /proposed_actions/.test(err) && /approval_role/.test(err), err);
  check("Finance and Service charters load with a named owner role", rt.charters.finance.owner.role === "Head of Finance" && rt.charters.service.owner.role === "Service head");
}

// 1. Replay or worker restart
const first = rt.ingest(event("EV-1", "INV-C-118"));
const again = rt.ingest(event("EV-1", "INV-C-118"));
check("Repeated business event: one case, marked duplicate", again.duplicate && again.case.id === first.case.id, first.case.id);
rt.observe(first.case.id, svc);
const p1 = rt.propose(first.case.id, reminder, svc).proposal;
check("Reminder to a dealer needs review (not automatic)", p1.status === "pending_review" && p1.mode === "review", p1.reason);
rt.store.close(); rt = boot(); // restart
const resumed = rt.getCase(first.case.id);
check("After a restart the case resumes with its prior state", resumed.status === "awaiting_approval" && resumed.evidence.invoice.balance === 96500, resumed.status);
check("After a restart the same suggestion does not create a second proposal", rt.propose(first.case.id, reminder, svc).repeated === true);
check("Approve once by the Chennai branch finance manager", rt.approve(p1.id, "priya", { payload_hash: p1.payload_hash }).ok);
const ex1 = rt.execute(p1.id, svc), ex2 = rt.execute(p1.id, svc);
rt.ingest(event("EV-1", "INV-C-118"));
check("At most one effect: executing twice and replaying the event sends one reminder", ex1.executed && ex2.repeated && rt.source.sentCount() === 1, ex1.ref);

// 2. One approval and a new invoice
rt.source.addInvoice({ id: "INV-C-131", dealer: "D-2144", branch: "Chennai", amount: 52000, balance: 52000, due: "2026-11-05" });
const c2 = rt.ingest(event("EV-2", "INV-C-131")).case; rt.observe(c2.id, svc);
const p2 = rt.propose(c2.id, reminder, svc).proposal;
check("A new invoice still needs its own decision", p2.status === "pending_review" && !rt.execute(p2.id, svc).executed && rt.source.sentCount() === 1);

// 3. Rejection, expiry, changed evidence
const rj = rt.reject(p2.id, "priya", "Dealer promised payment on Monday");
const h2 = rt.history(c2.id).at(-1);
check("Rejection: nothing runs; the case records the reason and its next owner", rj.ok && !rt.execute(p2.id, svc).executed && h2.detail.next === "Head of Finance", h2.detail.reason);
const c3 = rt.ingest(event("EV-3", "INV-B-207")).case; rt.observe(c3.id, svc);
const p3 = rt.propose(c3.id, reminder, svc).proposal;
check("Changed payload: an approval for a different message is refused", !rt.approve(p3.id, "arjun", { payload_hash: "something-else" }).ok);
hours(25);
const exp = rt.approve(p3.id, "arjun");
check("Expiry: an approval after 24 hours is refused and marked expired", !exp.ok && rt.getProposal(p3.id).status === "expired", exp.error);
const p3b = rt.propose(c3.id, reminder, svc).proposal; rt.approve(p3b.id, "arjun");
rt.source.postPayment("INV-B-207", 50000);
const st = rt.execute(p3b.id, svc);
check("Changed evidence: a part payment after approval stops the stale reminder", !st.executed && rt.getProposal(p3b.id).status === "stale" && rt.source.sentCount() === 1, st.reason);

// 4. New block and cross-branch request
const c4 = rt.ingest(event("EV-4", "INV-C-131", "recheck")).case; rt.observe(c4.id, svc);
const p4 = rt.propose(c4.id, { ...reminder, arguments: { message: "Second reminder for INV-C-131." } }, svc).proposal;
check("Only a policy administrator can change a standing rule", !rt.setRule({ adminId: "priya", agent: "finance", action: "send_payment_reminder", branches: ["Chennai"], mode: "block", reason: "x" }).ok);
const blk = rt.setRule({ adminId: "owner", agent: "finance", action: "send_payment_reminder", branches: ["Chennai"], mode: "block", reason: "Festive season: no dealer reminders in Chennai" });
check("New Block revokes the pending proposal at once; it cannot be approved or run", blk.revoked.includes(p4.id) && !rt.approve(p4.id, "priya").ok && !rt.execute(p4.id, svc).executed, `${blk.rule.key} v${blk.rule.version}`);
rt.setRule({ adminId: "owner", agent: "finance", action: "send_payment_reminder", branches: ["Chennai"], mode: "review", reason: "Festive pause over" });
const ruleRows = rt.store.all("SELECT version, mode, author, reason, superseded_at FROM rules WHERE rule_key LIKE 'finance:send_payment_reminder:%Chennai%' ORDER BY version");
check("Rule changes are versioned with author, reason and time", ruleRows.length === 2 && ruleRows[0].superseded_at && ruleRows[1].author === "owner", ruleRows.map((r) => `v${r.version} ${r.mode}`).join(", "));
const cross = rt.observe(first.case.id, person("arjun"));
check("Cross-branch read is denied before any data is returned", cross.blocked && !("evidence" in cross), cross.reason);
check("An approver from another branch cannot approve", !rt.approve(rt.propose(first.case.id, { ...reminder, arguments: { message: "Final reminder." } }, svc).proposal.id, "arjun").ok);
rt.setRule({ adminId: "owner", agent: "finance", action: "send_payment_reminder", branches: ["Bangalore"], mode: "auto", reason: "trial" });
const c5 = rt.ingest(event("EV-5", "INV-B-207", "recheck")).case; rt.observe(c5.id, svc);
check("Review takes precedence over Auto when both rules apply", rt.propose(c5.id, { ...reminder, arguments: { message: "Balance reminder." } }, svc).proposal.mode === "review");
const wo = rt.propose(c5.id, { decision: "propose", action: "write_off_balance", arguments: { amount: 108000 } }, svc).proposal;
check("Write-off through the agent is blocked and cannot be approved", wo.status === "blocked" && !rt.approve(wo.id, "arjun").ok, wo.reason);

// 5. Remote timeout and invalid model output
const bad1 = rt.propose(c5.id, "I think we should email them", svc), bad2 = rt.propose(c5.id, { decision: "propose", action: "delete_ledger" }, svc);
check("Invalid model output or an unsupported action produces no proposal and no effect", !bad1.ok && !bad2.ok, bad2.error);
const pending = rt.inbox("arjun").at(-1).proposal; rt.approve(pending.id, "arjun");
rt.source.failNextSend("timeout_after_send");
const t1 = rt.execute(pending.id, svc), sentAfterTimeout = rt.source.sentCount();
check("Timeout after sending: outcome stays pending reconciliation, no retry", t1.pending_reconcile && !rt.execute(pending.id, svc).executed && rt.getProposal(pending.id).status === "pending_reconcile");
const rc = rt.reconcile(pending.id);
check("Reconcile finds the delivery: recorded once, never sent twice", rc.delivered && rt.source.sentCount() === sentAfterTimeout && rt.getProposal(pending.id).status === "executed", rc.ref);
const c6 = rt.ingest(event("EV-6", "INV-C-131", "recheck2")).case; rt.observe(c6.id, svc);
const p6 = rt.propose(c6.id, { ...reminder, arguments: { message: "Please confirm payment date." } }, svc).proposal; rt.approve(p6.id, "priya");
rt.source.failNextSend("timeout_before_send");
const before = rt.source.sentCount(); rt.execute(p6.id, svc); const rc2 = rt.reconcile(p6.id); const retry = rt.execute(p6.id, svc);
check("Timeout before sending: reconcile says not delivered, then exactly one send", !rc2.delivered && retry.executed && rt.source.sentCount() === before + 1);

// Finance asks Service, waits, resumes; escalation
const d1 = rt.ingest(event("EV-7", "INV-C-104")).case; rt.observe(d1.id, svc);
const ans = rt.askService(d1.id, svc);
check("Finance asks Service: Service answers with its own identity; open dispute found", ans.status === "open" && ans.dispute_id === "SR-5531" && rt.store.one("SELECT parent_id FROM cases WHERE department = 'service'").parent_id === d1.id);
const pd = rt.propose(d1.id, reminder, svc).proposal; rt.approve(pd.id, "priya");
check("An approved reminder is not sent while the dispute is open", !rt.execute(pd.id, svc).executed && rt.getProposal(pd.id).status === "stale");
rt.wait(d1.id, { on: "dispute:SR-5531", reason: "Open delivery dispute", hours: 48, actor: svc });
rt.source.resolveDispute("SR-5531", "Replacement lids delivered, RES-778");
const woke = rt.wake({ id: "EV-8", name: "dispute_resolved", on: "dispute:SR-5531", ref: "RES-778" }), woke2 = rt.wake({ id: "EV-8", name: "dispute_resolved", on: "dispute:SR-5531" });
check("Resolution event wakes the waiting case once", woke.length === 1 && woke2.length === 0 && rt.getCase(d1.id).status === "open");
const d2 = rt.ingest(event("EV-9", "INV-C-118", "recheck")).case; rt.wait(d2.id, { on: "dealer:callback", reason: "Dealer to call back", hours: 1, actor: svc }); hours(2);
check("A wait past its deadline goes to the named escalation owner", rt.escalateOverdue(svc).includes(d2.id) && rt.history(d2.id).at(-1).detail.to === "Head of Finance");
rt.source.postPayment("INV-C-104", 240000);
check("Paid in the ledger: the case closes", rt.closeIfPaid(d1.id, svc) && rt.getCase(d1.id).status === "closed");
check("Inbox shows Chennai proposals to Priya only, never to Bangalore's approver", rt.inbox("priya").every((x) => x.case.branch === "Chennai") && rt.inbox("arjun").every((x) => x.case.branch === "Bangalore"));

rt.store.close(); fs.rmSync(DB, { force: true }); fs.rmSync(SRC, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
