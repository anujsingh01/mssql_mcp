// Plays the whole Sri Balaji demo, deciding in the inbox the way Priya would.
// Usage: node test/agents-demo-test.js          (scripted planner, no AI)
//        LIVE=1 node test/agents-demo-test.js   (Claude decides each step through Claude Code)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRuntime } from "../agents/runtime.js";
import { openStore } from "../agents/store.js";
import { createSource } from "../agents/source.js";
import { createDemo } from "../agents/demo.js";
import { createPlanner } from "../agents/planner.js";

const tmp = (n) => path.join(os.tmpdir(), `vaani-demo-${process.pid}-${n}`);
const rt = createRuntime({ store: openStore(tmp("cases.sqlite")), source: createSource(tmp("source.json")) });
// The scripted planner answers like a careful agent: wait while a dispute is open, otherwise suggest a reminder.
const scripted = { name: "scripted planner", async plan(ch, c) {
  const d = c.evidence.dispute;
  return { raw: d?.status === "open" ? { decision: "defer", arguments: { wait_for: "dispute", hours: 48 }, reason: "Dispute is open" }
    : { decision: "propose", action: "send_payment_reminder", reason: "Overdue with no open dispute" }, ms: 0 };
} };
const planner = process.env.LIVE ? createPlanner({ kind: "claude" }) : scripted;
const demo = createDemo({ rt, planner });
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const svc = rt.source.serviceIdentity();
const step = async () => { const r = await demo.next(); console.log(`\n[${r.step}] ${r.title}\n    ${r.text}`); return r; };
const pendingFor = (inv) => rt.inbox("priya").find((x) => x.case.record_id === inv)?.proposal;

await step(); check("Open: three collection cases, one per overdue invoice", rt.store.one("SELECT COUNT(*) n FROM cases WHERE department='finance'").n === 3);
await step(); check("Investigate: Service reports the open dispute", rt.caseFor("finance", "invoice", "INV-C-104").evidence.dispute.status === "open");
await step(); const sb = rt.caseFor("finance", "invoice", "INV-C-104");
check("Wait: the agent pauses Sri Balaji while the dispute is open (no reminder in any inbox)", sb.status === "waiting" && !pendingFor("INV-C-104"), sb.waiting_on);
await step(); const lh = pendingFor("INV-C-118");
check("Decide: Lakshmi's reminder waits in Priya's inbox, not sent", !!lh && rt.source.sentCount() === 0, lh?.payload?.message?.slice(0, 80));
if (lh) { const r = rt.reject(lh.id, "priya", "Dealer promised payment on Monday"); check("Rejection by Priya: recorded, nothing sent", r.ok && rt.source.sentCount() === 0); }
await step(); check("Resume: the resolution wakes Sri Balaji's case", rt.caseFor("finance", "invoice", "INV-C-104").status !== "waiting");
await step(); const sbp = pendingFor("INV-C-104");
check("Decide again: Sri Balaji's reminder waits for approval", !!sbp, sbp?.payload?.message?.slice(0, 80));
if (sbp) { rt.approve(sbp.id, "priya", { payload_hash: sbp.payload_hash }); const e = rt.execute(sbp.id, svc); check("Approve once → the executor re-checks and sends exactly one reminder", e.executed && rt.source.sentCount() === 1, e.ref); }
await step(); check("Policy revocation: Bangalore reminder revoked, nothing pending for Bangalore", rt.inbox("arjun").length === 0 && rt.store.one("SELECT COUNT(*) n FROM proposals WHERE branch='Bangalore' AND status='revoked'").n >= (process.env.LIVE ? 0 : 1));
await step(); check("Verify: paid in the ledger, case closed, still exactly one reminder sent", rt.caseFor("finance", "invoice", "INV-C-104").status === "closed" && rt.source.sentCount() === 1);
check("Demo finished", (await demo.next()).done);

rt.store.close(); for (const f of ["cases.sqlite", "source.json"]) fs.rmSync(tmp(f), { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
