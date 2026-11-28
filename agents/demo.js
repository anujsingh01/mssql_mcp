// The framework's page-4 case, played one step at a time on the made-up data: Sri Balaji Agencies (Chennai) owes
// Rs 2.4 lakh but has an open delivery dispute. Along the way it shows a rejection (Lakshmi Home Needs) and a
// policy revocation (Vijay Kitchen World, Bangalore). People decide in the inbox; the demo never approves for them.
const SB = "INV-C-104", LH = "INV-C-118", VK = "INV-B-207";
const ist = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const rupees = (n) => `Rs ${Number(n).toLocaleString("en-IN")}`;

export function createDemo({ rt, planner }) {
  const svc = rt.source.serviceIdentity();
  const fin = rt.charters.finance;
  const caseOf = (inv) => rt.caseFor("finance", "invoice", inv);
  const advance = (h) => rt.source.setClock(new Date(Date.parse(rt.source.now()) + h * 3600e3).toISOString());
  const today = () => new Date(rt.source.now()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" });

  // Ask the model, then let the runtime and the rules turn its suggestion into a proposal, a wait or an escalation.
  async function think(inv) {
    const c = caseOf(inv);
    const r = await planner.plan(fin, c, rt.history(c.id), today());
    if (!r.raw) return { error: r.error || "The model gave no answer.", ms: r.ms };
    const out = rt.propose(c.id, r.raw, svc);
    if (!out.ok) return { error: out.error, ms: r.ms };
    let said = {}; try { const t = String(r.raw); said = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)); } catch {}
    if (out.decision === "defer") {
      const dispute = c.evidence.dispute;
      const on = dispute?.status === "open" ? `dispute:${dispute.dispute_id}` : said.arguments?.wait_for === "dealer" ? `dealer:${inv}` : `recheck:${inv}`;
      rt.wait(c.id, { on, reason: said.reason || "Waiting", hours: Number(said.arguments?.hours) || 48, actor: svc });
    }
    return { decision: out.decision || "propose", proposal: out.proposal || null, reason: said.reason || "", ms: r.ms };
  }
  const told = (t) => (t.error ? `The ${planner.name} planner could not decide: ${t.error}` : t.proposal
    ? `${planner.name} suggested: ${t.proposal.action.replace(/_/g, " ")} (“${t.reason}”). The rules made it ${t.proposal.mode.toUpperCase()}${t.proposal.mode === "review" ? `: it now waits in the inbox for the ${t.proposal.branch} branch finance manager` : t.proposal.mode === "block" ? `: stopped (${t.proposal.reason})` : ""}.`
    : `${planner.name} chose to ${t.decision} (“${t.reason}”).`);

  const STEPS = [
    { stage: "Open", title: "Morning check finds overdue invoices", run: async () => {
      const day = rt.source.now().slice(0, 10), opened = [];
      for (const inv of rt.source.overdueInvoices()) { const r = rt.ingest({ id: `MORNING-${day}-${inv}`, kind: "scheduled", name: "morning_overdue_check", department: "finance", record: { type: "invoice", id: inv }, actor: svc }); opened.push(`${inv} → case ${r.case.id}`); }
      return `Opened one collection case per overdue invoice, owned by the Head of Finance: ${opened.join("; ")}. Running the check again would open nothing new.`;
    } },
    { stage: "Investigate", title: "Finance reads Sri Balaji's invoice and asks Service", run: async () => {
      const c = caseOf(SB), o = rt.observe(c.id, svc), a = rt.askService(c.id, svc);
      return `Balance ${rupees(o.evidence.balance)}, due ${o.evidence.due}. Service answered with its own access: dispute ${a.dispute_id} is ${a.status} (opened ${a.opened}). Reading and asking are automatic under the rules.`;
    } },
    { stage: "Wait", title: "The Finance agent decides what to do about Sri Balaji", run: async () => {
      const t = await think(SB), c = caseOf(SB);
      return `${told(t)}${c.status === "waiting" ? ` The case now waits for ${c.waiting_on} until ${ist(c.due_at)}; if nobody answers by then it goes to the ${fin.escalation.role}.` : ""}`;
    } },
    { stage: "Decide", title: "Lakshmi Home Needs: no dispute, so a reminder is suggested", run: async () => {
      const c = caseOf(LH); rt.observe(c.id, svc); const a = rt.askService(c.id, svc); advance(1);
      const t = await think(LH);
      return `Service reports dispute status: ${a.status}. ${told(t)} Try it: open the inbox as Priya and press Reject, for example “Dealer promised payment on Monday”.`;
    } },
    { stage: "Resume", title: "Service resolves the Sri Balaji dispute", run: async () => {
      advance(3);
      rt.source.resolveDispute("SR-5531", "RES-778: replacement lids delivered");
      const woke = rt.wake({ id: "EV-SR-5531-resolved", name: "dispute_resolved", on: "dispute:SR-5531", ref: "RES-778" });
      const c = caseOf(SB), o = rt.observe(c.id, svc), a = rt.askService(c.id, svc);
      return `${woke.length ? `The resolution woke case ${woke[0].id}.` : "No case was waiting (the agent did not pause earlier)."} Finance re-read the balance: ${rupees(o.evidence.balance)}. Dispute is now ${a.status} (${a.resolution_ref}).`;
    } },
    { stage: "Decide", title: "The Finance agent decides again", run: async () => {
      const t = await think(SB);
      return `${told(t)}${t.proposal?.mode === "review" ? " Open the inbox as Priya: you will see the evidence, the exact message and recipient, and when the approval expires. Press Approve once." : ""}`;
    } },
    { stage: "Act", title: "Owner blocks dealer reminders in Bangalore (policy revocation)", run: async () => {
      const c = caseOf(VK); rt.observe(c.id, svc); rt.askService(c.id, svc);
      const t = await think(VK);
      const r = rt.setRule({ adminId: "owner", agent: "finance", action: "send_payment_reminder", branches: ["Bangalore"], mode: "block", reason: "Bangalore dealer meet this week: no reminders" });
      return `Vijay Kitchen World (Bangalore): ${told(t)} Then the Owner changed the standing rule to BLOCK for Bangalore (version ${r.rule.version}, with a reason). ${r.revoked.length ? `Pending proposal ${r.revoked.join(", ")} was revoked at once and can no longer be approved.` : "There was nothing pending to revoke."}`;
    } },
    { stage: "Verify", title: "Sri Balaji pays; Finance verifies and closes", run: async () => {
      const c = caseOf(SB), sent = rt.store.all("SELECT p.id, r.provider_ref FROM proposals p JOIN receipts r ON r.proposal_id = p.id WHERE p.case_id = ?", c.id);
      const pending = rt.store.all("SELECT id FROM proposals WHERE case_id = ? AND status IN ('pending_review','approved')", c.id).map((r) => r.id);
      advance(20);
      rt.source.postPayment(SB, 240000);
      rt.observe(c.id, svc);
      const closed = rt.closeIfPaid(c.id, svc);
      const stale = pending.map((id) => rt.execute(id, svc)).filter((x) => !x.executed);
      return `${sent.length ? `Reminder ${sent.map((s) => s.provider_ref).join(", ")} had been sent once, with a receipt.` : "No reminder had been sent."} Sri Balaji then paid ${rupees(240000)}. Finance re-read the ledger: balance zero, so the case is ${closed ? "closed" : "still open"}.${stale.length ? ` A reminder still awaiting approval can no longer go out: ${stale[0].reason}` : ""}`;
    } },
  ];

  function state() { return { steps: STEPS.map(({ stage, title }) => ({ stage, title })), current: rt.store.getMeta("demo_step") || 0, log: rt.store.getMeta("demo_log") || [], planner: planner.name }; }
  async function next() {
    const i = rt.store.getMeta("demo_step") || 0;
    if (i >= STEPS.length) return { done: true, text: "The demo is finished. Start over to play it again." };
    const text = await STEPS[i].run();
    rt.store.setMeta("demo_step", i + 1);
    rt.store.setMeta("demo_log", [...(rt.store.getMeta("demo_log") || []), { step: i + 1, stage: STEPS[i].stage, title: STEPS[i].title, text, at: rt.source.now() }]);
    return { step: i + 1, title: STEPS[i].title, text };
  }
  return { state, next };
}
