// Cases screen: the Finance + Service demo (made-up data), the approval inbox and, for policy administrators,
// standing-rule changes. Uses $, el and toast from renderer.js.
let casePerson = "priya", caseBusy = false;
const rs = (n) => `Rs ${Number(n || 0).toLocaleString("en-IN")}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const plain = (s) => String(s || "").replace(/_/g, " ");
const STATUS = { open: "Open", waiting: "Waiting", awaiting_approval: "Awaiting approval", escalated: "Escalated", closed: "Closed" };

async function paintCases() {
  const s = await window.vaani.casesState(casePerson);
  $("caselabel").textContent = `${s.label} Nothing real is read or sent. Clock of the demo: ${when(s.now)}. Planner: ${s.demo.planner}.`;
  const sel = $("caseperson");
  if (!sel.options.length) for (const p of s.people) { const o = el("option", "", `${p.name} · ${plain(p.role)}${p.branches.includes("*") ? "" : " · " + p.branches.join(", ")}`); o.value = p.id; sel.append(o); }
  sel.value = casePerson;

  // Demo steps and what each one did.
  const st = $("casestages"); st.replaceChildren();
  s.demo.steps.forEach((x, i) => { const li = el("li", i < s.demo.current ? "done" : i === s.demo.current ? "now" : "", `${x.stage}: ${x.title}`); st.append(li); });
  $("casestep").textContent = s.demo.current >= s.demo.steps.length ? "Finished" : `Play step ${s.demo.current + 1}`;
  $("casestep").disabled = caseBusy || s.demo.current >= s.demo.steps.length;
  const log = $("caselog"); log.replaceChildren();
  for (const x of [...s.demo.log].reverse()) { const d = el("div", "logitem"); d.append(el("b", "", `${x.step}. ${x.title}`), el("p", "", x.text)); log.append(d); }

  // Inbox for the person acting.
  const inbox = $("caseinbox"); inbox.replaceChildren();
  $("inboxtitle").textContent = `Waiting for ${s.me?.name || "you"}'s decision (${s.inbox.length})`;
  if (!s.inbox.length) inbox.append(el("p", "fine2", s.me?.role === "policy_admin" ? "Policy administrators change standing rules below; branch finance managers approve individual cases." : s.me?.role === "service_manager" ? "Service answers Finance's questions automatically; nothing needs your approval yet." : "Nothing to decide right now. Play the next step."));
  for (const x of s.inbox) inbox.append(inboxCard(x));

  // All cases.
  const list = $("caselist"); list.replaceChildren();
  const head = el("div", "crow head"); for (const h of ["Case", "Dealer / record", "Branch", "Status", "Last step"]) head.append(el("span", "", h)); list.append(head);
  for (const c of s.cases) {
    const r = el("button", "crow");
    const who = c.evidence?.invoice?.dealer || (c.record_type === "dispute_question" ? "Dispute question from Finance" : c.record_id);
    r.append(el("span", "", `${c.id} · ${c.department}`), el("span", "", `${who} · ${c.record_id}`), el("span", "", c.branch || ""), el("span", `st ${c.status}`, STATUS[c.status] || plain(c.status) + (c.waiting_on ? "" : "")),
      el("span", "", c.last ? `${plain(c.last.what)} · ${when(c.last.at)}` : ""));
    r.onclick = async () => { const nxt = r.nextElementSibling; if (nxt?.classList.contains("timeline")) return nxt.remove(); r.after(timeline(await window.vaani.casesHistory(c.id), c)); };
    list.append(r);
  }

  // Standing rules: only for policy administrators.
  $("policybox").hidden = !s.rules;
  if (s.rules) {
    const t = $("ruletable"); t.replaceChildren();
    const h = el("div", "crow head rules"); for (const x of ["Action", "Branches", "Mode", "Version · author", "Reason"]) h.append(el("span", "", x)); t.append(h);
    for (const r of s.rules.filter((r) => r.agent === "finance")) { const row = el("div", "crow rules"); const b = JSON.parse(r.branches); row.append(el("span", "", plain(r.action)), el("span", "", b === "*" ? "All" : b.join(", ")), el("span", `mode ${r.mode}`, r.mode), el("span", "", `v${r.version} · ${r.author}`), el("span", "", r.reason || "")); t.append(row); }
    const a = $("ruleaction"); if (!a.options.length) for (const x of s.actions) { const o = el("option", "", plain(x)); o.value = x; a.append(o); }
    const b = $("rulebranch"); if (b.options.length < 2) for (const x of s.branches) { const o = el("option", "", x); o.value = x; b.append(o); }
  }
}

// "rule finance:send_payment_reminder:"*" v1 (starting rule)" → "Needs review · all branches · version 1 (starting rule)"
function ruleWords(p) {
  const m = String(p.reason || "").match(/rule \w+:\w+:(\S+) v(\d+)(?: \((.*)\))?/);
  if (!m) return p.reason || "";
  const b = JSON.parse(m[1]);
  return `${{ review: "Needs review", auto: "Automatic", block: "Blocked" }[p.mode] || p.mode} · ${b === "*" ? "all branches" : b.join(", ")} · version ${m[2]}${m[3] ? ` (${m[3]})` : ""}`;
}
function fact(k, v) { const d = el("div", "fact"); d.append(el("span", "k", k), el("span", "v", v)); return d; }
function inboxCard(x) {
  const p = x.proposal, c = x.case, inv = c.evidence?.invoice || {}, dsp = c.evidence?.dispute;
  const card = el("div", "card approval");
  const act = plain(p.action); card.append(el("b", "", `${act[0].toUpperCase()}${act.slice(1)} · ${inv.dealer || p.record_id} (${p.branch})`));
  const facts = el("div", "facts");
  facts.append(fact("Invoice", p.record_id), fact("Balance", rs(inv.balance)), fact("Was due", inv.due || ""), fact("Dispute", dsp ? `${dsp.status}${dsp.dispute_id ? " · " + dsp.dispute_id : ""}${dsp.resolution_ref ? " · " + dsp.resolution_ref : ""}` : "not checked"),
    fact("Evidence read", when(inv.read_at)), fact("Case owner", c.owner_role), fact("Rule that applies", ruleWords(p)), fact("Approval expires", when(p.expires_at)));
  card.append(facts);
  if (p.payload?.message) { const m = el("div", "message"); m.append(el("span", "k", `Exact message to ${p.payload.to}`), el("p", "", p.payload.message)); card.append(m); }
  const why = x.history.filter((h) => h.what === "proposed").at(-1)?.detail?.why;
  if (why) card.append(el("p", "fine2", `Why the agent suggests it: ${why}`));
  const reason = document.createElement("input"); reason.type = "text"; reason.placeholder = "Reason (needed to reject)";
  const err = el("span", "err", "");
  const ok = el("button", "primary", "Approve once"), no = el("button", "ghost", "Reject");
  reason.oninput = () => { err.textContent = ""; };
  ok.onclick = async () => {
    ok.disabled = no.disabled = true;
    const r = await window.vaani.casesApprove(casePerson, p.id, p.payload_hash);
    toast(!r.ok ? r.error : r.executed ? `Approved once. Sent with receipt ${r.ref}.` : `Approved, but not sent: ${r.reason || "outcome pending"}`);
    paintCases();
  };
  no.onclick = async () => {
    if (!reason.value.trim()) { err.textContent = "Write a reason first."; reason.focus(); return; }
    const r = await window.vaani.casesReject(casePerson, p.id, reason.value.trim());
    toast(r.ok ? "Rejected. The case goes back to its owner with your reason." : r.error); paintCases();
  };
  const row = el("div", "row"); row.append(reason, ok, no); card.append(row, err);
  return card;
}

function timeline(items, c) {
  const box = el("div", "timeline");
  if (c.waiting_on) box.append(el("p", "fine2", `Waiting for ${c.waiting_on} until ${when(c.due_at)}: ${c.waiting_reason || ""}`));
  for (const h of items) { const d = el("div", "tl"); d.append(el("span", "k", `${when(h.at)} · ${h.actor}`), el("span", "", `${plain(h.what)}${h.detail ? ": " + Object.entries(h.detail).filter(([, v]) => v != null && typeof v !== "object").map(([k, v]) => `${plain(k)} ${v}`).join(", ") : ""}`)); box.append(d); }
  return box;
}

$("casesbtn").onclick = async () => { $("cases").hidden = false; await paintCases(); };
$("closecases").onclick = () => { $("cases").hidden = true; };
$("cases").addEventListener("click", (e) => { if (e.target.id === "cases") $("cases").hidden = true; });
$("caseperson").onchange = (e) => { casePerson = e.target.value; paintCases(); };
$("casestep").onclick = async () => {
  caseBusy = true; $("casestep").disabled = true; $("casebusy").textContent = "Working… the Finance agent may take a few seconds to decide.";
  const r = await window.vaani.casesStep();
  caseBusy = false; $("casebusy").textContent = r.error ? `That step failed: ${r.error}` : "";
  await paintCases();
};
$("casereset").onclick = async () => { await window.vaani.casesReset(); $("caseperson").replaceChildren(); casePerson = "priya"; toast("Demo reset to the start."); paintCases(); };
$("rulesave").onclick = async () => {
  const reason = $("rulereason").value.trim();
  if (!reason) { $("rulestatus").textContent = "Write a reason first."; return; }
  const b = $("rulebranch").value;
  const r = await window.vaani.casesPolicy(casePerson, { action: $("ruleaction").value, branches: b === "*" ? "*" : [b], mode: $("rulemode").value, reason });
  $("rulestatus").textContent = r.ok ? `Saved as version ${r.rule.version}.${r.revoked.length ? ` Revoked at once: ${r.revoked.join(", ")}.` : ""}` : r.error;
  $("rulereason").value = ""; paintCases();
};
