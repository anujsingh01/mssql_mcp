// The case runner. It opens or resumes a case from an event, gathers evidence through policy-checked reads,
// turns a model's suggestion into a proposal, takes one-time approvals and executes an approved action once,
// with a receipt. The model only suggests; everything that decides or acts lives here.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { openStore } from "./store.js";
import { decide, seedRules } from "./policy.js";
import { createSource } from "./source.js";
import pack from "../src/company.cjs";

const REQUIRED = ["id", "name", "goal", "triggers", "owner", "branches", "read_tools", "proposed_actions", "approval_role", "escalation"];
const REVIEW_HOURS = 24;
const ACTIVE = ["ready", "pending_review", "approved"];

export function loadCharters(dir = pack.file("departments")) {
  const out = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const missing = REQUIRED.filter((k) => c[k] == null || (Array.isArray(c[k]) && !c[k].length));
    if (missing.length || !c.owner.role) throw new Error(`Charter ${f} is missing: ${[...missing, ...(c.owner?.role ? [] : ["owner.role"])].join(", ")}`);
    out[c.id] = c;
  }
  return out;
}

// Same payload, same fingerprint, whatever order the fields arrive in.
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const fingerprint = (v) => createHash("sha256").update(JSON.stringify(canon(v))).digest("hex").slice(0, 16);
const addHours = (iso, h) => new Date(Date.parse(iso) + h * 3600e3).toISOString();
const later = (a, b) => Date.parse(a) > Date.parse(b);

export function validateModelOutput(raw, charter) {
  let v = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { return { ok: false, error: "The model's reply was not valid JSON." }; } }
  if (!v || !["propose", "defer", "escalate"].includes(v.decision)) return { ok: false, error: "The model must choose propose, defer or escalate." };
  if (v.decision === "propose") {
    if (!charter.proposed_actions.includes(v.action)) return { ok: false, error: `"${v.action}" is not an action the ${charter.name} agent may propose.` };
    if (v.arguments != null && typeof v.arguments !== "object") return { ok: false, error: "Arguments must be an object." };
  }
  return { ok: true, value: { decision: v.decision, action: v.action || null, arguments: v.arguments || {}, reason: String(v.reason || "") } };
}

export function createRuntime({ store = openStore(), source = createSource() } = {}) {
  const charters = loadCharters();
  seedRules(store, pack.json("policies-seed.json"), source.now());
  const now = () => source.now();
  const charter = (id) => { if (!charters[id]) throw new Error(`No department called ${id}.`); return charters[id]; };
  const nextId = (prefix, table) => `${prefix}-${store.one(`SELECT COUNT(*) n FROM ${table}`).n + 101}`;
  const name = (a) => a.name || a.id;
  const setCase = (id, f) => { const k = Object.keys(f); store.run(`UPDATE cases SET ${k.map((x) => `${x} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, ...k.map((x) => (f[x] != null && typeof f[x] === "object" ? JSON.stringify(f[x]) : f[x])), now(), id); };
  const branchOf = (record) => (record.type === "invoice" || record.type === "dispute_question" ? source.invoice(record.id)?.branch : record.branch ?? null);

  function openOrResume(department, record, actor, why, parentId = null) {
    const ch = charter(department), key = `${department}:${record.type}:${record.id}`;
    const found = store.one("SELECT id, status FROM cases WHERE case_key = ?", key);
    if (found) {
      if (found.status === "closed") { setCase(found.id, { status: "open" }); store.note(found.id, now(), name(actor), "reopened", { why }); }
      else store.note(found.id, now(), name(actor), "resumed", { why });
      return store.getCase(found.id);
    }
    const id = nextId("C", "cases");
    store.run(`INSERT INTO cases (id, case_key, department, goal, owner_role, branch, record_type, record_id, status, parent_id, evidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, '{}', ?, ?)`, id, key, department, ch.goal, ch.owner.role, branchOf(record), record.type, record.id, parentId, now(), now());
    store.note(id, now(), name(actor), "opened", { why, owner: ch.owner.role });
    return store.getCase(id);
  }

  /** An incoming trigger. A repeated event ID changes nothing and returns the case it already opened. */
  function ingest(event) {
    const seen = store.one("SELECT case_id FROM events WHERE event_id = ?", event.id);
    if (seen) return { duplicate: true, case: store.getCase(seen.case_id) };
    const c = openOrResume(event.department, event.record, event.actor, `${event.kind}:${event.name}`);
    store.run("INSERT INTO events (event_id, received_at, kind, name, case_id) VALUES (?, ?, ?, ?, ?)", event.id, now(), event.kind, event.name, c.id);
    return { duplicate: false, case: c };
  }

  function addEvidence(c, part) {
    const before = JSON.stringify(c.evidence[Object.keys(part)[0]] ?? null), after = JSON.stringify(Object.values(part)[0]);
    const evidence = { ...c.evidence, ...part };
    setCase(c.id, { evidence, evidence_rev: c.evidence_rev + (before === after ? 0 : 1) });
    return store.getCase(c.id);
  }

  /** Reads the invoice through the policy check: an out-of-scope read is refused before any data is returned. */
  function observe(caseId, actor) {
    const c = store.getCase(caseId), ch = charter(c.department);
    const d = decide(store, ch, { action: "read_invoice", branch: c.branch, actor });
    if (d.mode !== "auto") { store.note(caseId, now(), name(actor), "read refused", { reason: d.reason }); return { blocked: true, reason: d.reason }; }
    const inv = source.invoice(c.record_id);
    const ev = addEvidence(c, { invoice: { id: inv.id, dealer: inv.dealer.name, contact: inv.dealer.contact, balance: inv.balance, due: inv.due, read_at: now(), source: source.label } });
    store.note(caseId, now(), name(actor), "read invoice", { balance: inv.balance, rule: d.reason });
    return { evidence: ev.evidence.invoice, evidence_rev: ev.evidence_rev };
  }

  /** Finance asks Service. Service answers with its own identity and scope; the parent case keeps one owner. */
  function askService(caseId, actor) {
    const c = store.getCase(caseId);
    const ask = decide(store, charter(c.department), { action: "ask_service_dispute_status", branch: c.branch, actor });
    if (ask.mode !== "auto") return { blocked: true, reason: ask.reason };
    const svc = source.serviceIdentity();
    const child = openOrResume("service", { type: "dispute_question", id: c.record_id }, svc, `handoff from ${caseId}`, caseId);
    const read = decide(store, charter("service"), { action: "read_dispute", branch: child.branch, actor: svc });
    if (read.mode !== "auto") { store.note(child.id, now(), svc.id, "read refused", { reason: read.reason }); return { blocked: true, reason: read.reason }; }
    const dsp = source.dispute(c.record_id);
    const answer = dsp ? { dispute_id: dsp.id, status: dsp.status, resolution_ref: dsp.resolution || null, opened: dsp.opened } : { status: "none" };
    store.note(child.id, now(), svc.id, "answered", answer);
    setCase(child.id, { status: "closed", evidence: { answer } });
    addEvidence(store.getCase(caseId), { dispute: answer });
    store.note(caseId, now(), name(actor), "service answered", { child: child.id, ...answer });
    return answer;
  }

  function wait(caseId, { on, reason, hours, actor }) {
    setCase(caseId, { status: "waiting", waiting_on: on, waiting_reason: reason, due_at: addHours(now(), hours) });
    store.note(caseId, now(), name(actor), "waiting", { on, reason, until: addHours(now(), hours) });
    return store.getCase(caseId);
  }

  /** A business event wakes the cases waiting on it (once per event ID). */
  function wake(event) {
    if (store.one("SELECT 1 x FROM events WHERE event_id = ?", event.id)) return [];
    const woken = store.all("SELECT id FROM cases WHERE status = 'waiting' AND waiting_on = ?", event.on).map((r) => r.id);
    for (const id of woken) { setCase(id, { status: "open", waiting_on: null, waiting_reason: null }); store.note(id, now(), event.actor?.id || "system", "resumed", { by: event.name, ref: event.ref || null }); }
    store.run("INSERT INTO events (event_id, received_at, kind, name, case_id) VALUES (?, ?, 'event', ?, ?)", event.id, now(), event.name, woken[0] || null);
    return woken.map((id) => store.getCase(id));
  }

  /** Waits past their deadline go to the department's named escalation owner. */
  function escalateOverdue(actor) {
    const late = store.all("SELECT id, department FROM cases WHERE status = 'waiting' AND due_at < ?", now());
    for (const r of late) { const role = charter(r.department).escalation.role; setCase(r.id, { status: "escalated" }); store.note(r.id, now(), name(actor), "escalated", { to: role }); }
    return late.map((r) => r.id);
  }

  function buildPayload(c, action, args) {
    if (action === "send_payment_reminder") {
      const inv = c.evidence.invoice;
      if (!inv) throw new Error("Read the invoice before proposing a reminder.");
      return { invoice: inv.id, dealer: inv.dealer, to: inv.contact, amount: inv.balance, message: String(args.message || `Payment of Rs ${inv.balance.toLocaleString("en-IN")} against invoice ${inv.id} was due on ${inv.due}. Please arrange payment or tell us if anything is pending.`) };
    }
    return { ...args, record: c.record_id };
  }

  /** Turns a model's validated suggestion into a proposal, with the mode the current rules give it. */
  function propose(caseId, raw, actor, { once = false } = {}) {
    const c = store.getCase(caseId), ch = charter(c.department);
    const v = validateModelOutput(raw, ch);
    if (!v.ok) { store.note(caseId, now(), name(actor), "model output rejected", { error: v.error }); return { ok: false, error: v.error }; }
    if (v.value.decision !== "propose") {
      if (v.value.decision === "escalate") setCase(caseId, { status: "escalated" });
      store.note(caseId, now(), name(actor), v.value.decision, { reason: v.value.reason });
      return { ok: true, decision: v.value.decision };
    }
    const { action } = v.value, payload = buildPayload(c, action, v.value.arguments);
    const hash = fingerprint({ tenant: pack.id, branch: c.branch, record: c.record_id, action, payload });
    // once: a person's request already carried out (the same task, the same date) is not done a second time.
    const seen = once ? [...ACTIVE, "executed"] : ACTIVE;
    const dup = store.one(`SELECT id FROM proposals WHERE case_id = ? AND payload_hash = ? AND status IN (${seen.map(() => "?").join(",")})`, caseId, hash, ...seen);
    if (dup) return { ok: true, proposal: store.getProposal(dup.id), repeated: true };
    const d = decide(store, ch, { action, branch: c.branch, actor });
    const status = { auto: "ready", review: "pending_review", block: "blocked" }[d.mode];
    const id = nextId("P", "proposals");
    store.run(`INSERT INTO proposals (id, case_id, agent, action, branch, record_id, payload, payload_hash, evidence_rev, mode, rule_ids, status, reason, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, caseId, ch.id, action, c.branch, c.record_id, JSON.stringify(payload), hash, c.evidence_rev,
      d.mode, JSON.stringify(d.rule_ids), status, d.reason, d.mode === "review" ? addHours(now(), REVIEW_HOURS) : null, now());
    if (d.mode === "review") setCase(caseId, { status: "awaiting_approval" });
    store.note(caseId, now(), name(actor), d.mode === "block" ? "proposal blocked" : "proposed", { proposal: id, action, mode: d.mode, why: v.value.reason, rule: d.reason });
    return { ok: true, proposal: store.getProposal(id) };
  }

  function checkApprover(p, personId) {
    const ch = charter(p.agent), person = source.person(personId);
    if (!person) return "Unknown approver.";
    if (person.role !== ch.approval_role) return `${person.name} is not a ${ch.approval_role.replace(/_/g, " ")}.`;
    if (!person.branches.includes("*") && !person.branches.includes(p.branch)) return `${person.name} cannot approve for ${p.branch}.`;
    return null;
  }

  /** Approve once: binds to this exact proposal (record, action, payload) until it expires. */
  function approve(proposalId, personId, { payload_hash } = {}) {
    const p = store.getProposal(proposalId), problem = checkApprover(p, personId);
    if (problem) return { ok: false, error: problem };
    if (p.status !== "pending_review") return { ok: false, error: `This proposal is ${p.status.replace(/_/g, " ")}, so it cannot be approved.` };
    if (later(now(), p.expires_at)) { store.run("UPDATE proposals SET status = 'expired' WHERE id = ?", p.id); store.note(p.case_id, now(), personId, "approval expired", { proposal: p.id }); return { ok: false, error: "This proposal has expired. A new one is needed." }; }
    if (payload_hash && payload_hash !== p.payload_hash) return { ok: false, error: "What you approved differs from the proposal (recipient, amount or message changed). A new proposal is needed." };
    store.run("UPDATE proposals SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?", personId, now(), p.id);
    store.note(p.case_id, now(), personId, "approved once", { proposal: p.id, payload_hash: p.payload_hash });
    return { ok: true, proposal: store.getProposal(p.id) };
  }

  function reject(proposalId, personId, reason) {
    const p = store.getProposal(proposalId), problem = checkApprover(p, personId);
    if (problem) return { ok: false, error: problem };
    if (p.status !== "pending_review") return { ok: false, error: `This proposal is ${p.status.replace(/_/g, " ")}.` };
    store.run("UPDATE proposals SET status = 'rejected', reason = ?, decided_by = ?, decided_at = ? WHERE id = ?", reason, personId, now(), p.id);
    setCase(p.case_id, { status: "open" });
    store.note(p.case_id, now(), personId, "rejected", { proposal: p.id, reason, next: charter(p.agent).owner.role });
    return { ok: true };
  }

  /** A standing-rule change by a policy administrator: versioned, with author and reason. A new Block revokes matching pending work at once. */
  function setRule({ adminId, agent, action, branches, mode, reason }) {
    const admin = source.person(adminId);
    if (admin?.role !== "policy_admin") return { ok: false, error: "Only a policy administrator can change standing rules." };
    if (!["auto", "review", "block"].includes(mode) || !reason) return { ok: false, error: "A rule needs a mode (auto, review or block) and a reason." };
    const b = JSON.stringify(branches === "*" ? "*" : branches), key = `${agent}:${action}:${b}`;
    const version = (store.one("SELECT MAX(version) v FROM rules WHERE rule_key = ?", key).v || 0) + 1;
    store.run("UPDATE rules SET superseded_at = ? WHERE rule_key = ? AND superseded_at IS NULL", now(), key);
    store.run("INSERT INTO rules (rule_key, version, agent, action, branches, mode, author, reason, effective_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", key, version, agent, action, b, mode, admin.id, reason, now());
    const revoked = [];
    if (mode === "block") {
      for (const p of store.all(`SELECT id, case_id, branch FROM proposals WHERE agent = ? AND action = ? AND status IN (${ACTIVE.map(() => "?").join(",")})`, agent, action, ...ACTIVE)) {
        if (branches !== "*" && !branches.includes(p.branch)) continue;
        store.run("UPDATE proposals SET status = 'revoked', reason = ? WHERE id = ?", `Blocked by rule ${key} v${version}: ${reason}`, p.id);
        setCase(p.case_id, { status: "open" });
        store.note(p.case_id, now(), admin.id, "revoked by new rule", { proposal: p.id, rule: `${key} v${version}`, reason });
        revoked.push(p.id);
      }
    }
    return { ok: true, rule: { key, version, mode }, revoked };
  }

  function effect(p, done) {
    if (done) return done; // the caller already acted (e.g. a task made in Voice to Tick) and hands over its reference
    if (p.action === "send_payment_reminder") return source.sendReminder(p.id, p.payload);
    if (p.action === "schedule_recheck" || p.action === "create_internal_task") return { ref: `INT-${p.id}`, simulated: true };
    throw new Error(`No executor for ${p.action}.`);
  }

  // What would make the approved action wrong now? Paid, a different balance, or a dispute that is open.
  function staleReason(p) {
    if (p.action !== "send_payment_reminder") return null;
    const inv = source.invoice(p.record_id), dsp = source.dispute(p.record_id);
    if (inv.balance <= 0) return "The invoice has been paid since the proposal.";
    if (inv.balance !== p.payload.amount) return `The balance changed from Rs ${p.payload.amount} to Rs ${inv.balance}.`;
    if (dsp?.status === "open") return `Dispute ${dsp.id} is open.`;
    return null;
  }

  function receipt(p, outcome, r, detail = null) {
    store.run("INSERT INTO receipts (proposal_id, at, outcome, provider_ref, detail) VALUES (?, ?, ?, ?, ?)", p.id, now(), outcome, r?.ref || null, detail && JSON.stringify(detail));
    store.run("UPDATE proposals SET status = 'executed' WHERE id = ?", p.id);
    store.note(p.case_id, now(), "executor", "done", { proposal: p.id, outcome, ref: r?.ref || null });
  }

  /** Re-checks the rules and the record, then acts once. A repeated call never repeats the effect. */
  function execute(proposalId, actor, { done = null } = {}) {
    const p = store.getProposal(proposalId);
    if (p.status === "executed") return { executed: true, repeated: true, receipt: store.one("SELECT * FROM receipts WHERE proposal_id = ? ORDER BY n DESC", p.id) };
    if (!["ready", "approved"].includes(p.status)) return { executed: false, reason: `The proposal is ${p.status.replace(/_/g, " ")}.` };
    if (p.expires_at && later(now(), p.expires_at)) { store.run("UPDATE proposals SET status = 'expired' WHERE id = ?", p.id); store.note(p.case_id, now(), "executor", "expired before acting", { proposal: p.id }); return { executed: false, reason: "The approval expired before the action ran." }; }
    const d = decide(store, charter(p.agent), { action: p.action, branch: p.branch, actor });
    if (d.mode === "block") { store.run("UPDATE proposals SET status = 'revoked', reason = ? WHERE id = ?", d.reason, p.id); store.note(p.case_id, now(), "executor", "stopped by current rules", { proposal: p.id, reason: d.reason }); return { executed: false, reason: d.reason }; }
    if (d.mode === "review" && p.status === "ready") { store.run("UPDATE proposals SET status = 'pending_review', expires_at = ? WHERE id = ?", addHours(now(), REVIEW_HOURS), p.id); return { executed: false, reason: "The rules now need a review first." }; }
    const stale = staleReason(p);
    if (stale) { store.run("UPDATE proposals SET status = 'stale', reason = ? WHERE id = ?", stale, p.id); setCase(p.case_id, { status: "open" }); store.note(p.case_id, now(), "executor", "not sent: evidence changed", { proposal: p.id, reason: stale }); return { executed: false, reason: stale }; }
    store.run("UPDATE proposals SET status = 'sending' WHERE id = ?", p.id);
    // A case already waiting for a recheck keeps waiting: acting on one request must not drop another.
    try { const r = effect(p, done); receipt(p, done ? "done" : "sent", r); if (store.getCase(p.case_id).status !== "waiting") setCase(p.case_id, { status: "open" }); return { executed: true, ref: r.ref }; }
    catch (e) {
      if (e.timeout) { store.run("UPDATE proposals SET status = 'pending_reconcile', reason = ? WHERE id = ?", e.message, p.id); store.note(p.case_id, now(), "executor", "outcome unknown", { proposal: p.id, reason: e.message }); return { executed: false, pending_reconcile: true }; }
      store.run("UPDATE proposals SET status = 'failed', reason = ? WHERE id = ?", e.message, p.id); store.note(p.case_id, now(), "executor", "failed", { proposal: p.id, error: e.message }); return { executed: false, reason: e.message };
    }
  }

  /** After a timeout (or a crash while sending): ask the provider what happened before any retry. */
  function reconcile(proposalId) {
    const p = store.getProposal(proposalId);
    if (!["pending_reconcile", "sending"].includes(p.status)) return { ok: false, error: `Nothing to reconcile: the proposal is ${p.status}.` };
    let found;
    try { found = p.action === "send_payment_reminder" ? source.lookupSend(p.id) : null; }
    catch { store.note(p.case_id, now(), "executor", "cannot confirm outcome", { proposal: p.id, to: charter(p.agent).owner.role }); return { ok: false, needs_owner: true }; }
    if (found) { receipt(p, "sent (confirmed after timeout)", found); return { ok: true, delivered: true, ref: found.ref }; }
    store.run("UPDATE proposals SET status = ? WHERE id = ?", p.decided_by ? "approved" : "ready", p.id);
    store.note(p.case_id, now(), "executor", "not delivered: safe to retry", { proposal: p.id });
    return { ok: true, delivered: false };
  }

  function closeIfPaid(caseId, actor) {
    const c = store.getCase(caseId), inv = source.invoice(c.record_id);
    if (inv.balance > 0) return false;
    setCase(caseId, { status: "closed" }); store.note(caseId, now(), name(actor), "closed", { reason: "Balance is zero in the ledger." });
    return true;
  }

  /**
   * A person's own request (e.g. "Follow up" or "Assign" on the Today screen): opens or resumes the case for that
   * record, keeps what the person saw as evidence and turns the request into a proposal under the current rules.
   * No model is involved: the person chose the action. Asking twice the same day changes nothing.
   */
  function request({ department, record, actor, action, args = {}, reason, evidence = null, eventId }) {
    const ch = charter(department);
    if (!ch.proposed_actions.includes(action)) return { ok: false, error: `The ${ch.name} agent cannot ${action.replace(/_/g, " ")}.` };
    const { case: opened } = ingest({ id: eventId, kind: "request", name: action, department, record, actor });
    let c = opened;
    if (evidence) {
      const read = decide(store, ch, { action: ch.read_tools[0], branch: c.branch, actor });
      if (read.mode !== "auto") { store.note(c.id, now(), name(actor), "read refused", { reason: read.reason }); return { ok: false, error: read.reason, case: c }; }
      c = addEvidence(c, evidence);
    }
    const out = propose(c.id, { decision: "propose", action, arguments: args, reason }, actor, { once: true });
    return { ...out, case: store.getCase(c.id) };
  }

  /** Open cases for these records, newest step last: what Vaani is already doing about each one. */
  function openFor(department, type, ids) {
    const out = {};
    for (const id of ids) {
      const r = store.one("SELECT id FROM cases WHERE case_key = ? AND status != 'closed'", `${department}:${type}:${id}`);
      if (r) out[id] = store.getCase(r.id);
    }
    return out;
  }

  function close(caseId, actor, reason) { setCase(caseId, { status: "closed", waiting_on: null }); store.note(caseId, now(), name(actor), "closed", { reason }); return store.getCase(caseId); }

  /** An approver's inbox: proposals waiting for them, with the evidence and expiry. */
  function inbox(personId) {
    return store.all("SELECT id FROM proposals WHERE status = 'pending_review' ORDER BY created_at").map((r) => store.getProposal(r.id))
      .filter((p) => !checkApprover(p, personId))
      .map((p) => ({ proposal: p, case: store.getCase(p.case_id), expires_at: p.expires_at }));
  }

  return { charters, store, source, ingest, observe, askService, wait, wake, escalateOverdue, propose, approve, reject, setRule, execute, reconcile, closeIfPaid, inbox, request, openFor, close,
    caseFor: (department, type, id) => { const r = store.one("SELECT id FROM cases WHERE case_key = ?", `${department}:${type}:${id}`); return r ? store.getCase(r.id) : null; },
    rules: () => store.all("SELECT rule_key, version, agent, action, branches, mode, author, reason, effective_at FROM rules WHERE superseded_at IS NULL ORDER BY agent, action"),
    getCase: store.getCase, getProposal: store.getProposal, history: store.history };
}
