// Discovery screen: a spoken interview. Vaani speaks, listens when the person pauses, shows what it understood,
// and asks the next question. Tap the microphone to interrupt. Uses $, el, toast, lang, gender, person and bestVoice from renderer.js.
window.discoveryOn = false;
const D = { session: null, listening: false, talking: false, busy: false, buffer: "", turn: 0, stopped: false, topics: [] };
const dstate = (t) => { $("discstate").textContent = t; };
const dmic = (s) => { $("discmic").dataset.state = s; };

async function discOpen() {
  window.discoveryOn = true; $("discovery").hidden = false;
  const s = await window.vaani.discoveryState();
  $("disccompany").textContent = s.company; D.topics = s.topics;
  $("dm-kpicount").textContent = s.kpiCount ? `${s.kpiCount} KPIs` : "no KPI list yet";
  $("dm-kpi").disabled = !s.kpiCount; if (!s.kpiCount) $("dm-int").checked = true;
  const sel = $("discws"); sel.replaceChildren(el("option", "", "Start a new project"));
  sel.firstChild.value = "";
  for (const w of s.workspaces) { const o = el("option", "", `Continue: ${w.name}`); o.value = w.id; sel.append(o); }
  if (s.workspaces[0]) sel.value = s.workspaces[0].id;
  $("discname").hidden = !!sel.value;
  if (!$("discperson").value && typeof person !== "undefined" && person) { $("discrole").value = person.label; }
  $("discsetup").hidden = false; $("disctalk").hidden = true;
}
function discClose() {
  D.stopped = true; window.vaani.listenStop(); window.vaani.speakStop();
  window.discoveryOn = false; $("discovery").hidden = true; D.session = null;
}

async function discStart() {
  const name = $("discperson").value.trim(), role = $("discrole").value.trim();
  if (!name) { toast("Say who you are first: type your name."); $("discperson").focus(); return; }
  D.mode = $("dm-kpi").checked ? "kpi" : "interview";
  const r = await window.vaani.discoveryStart({ workspaceId: $("discws").value || null, name: $("discname").value.trim(), person: name, role: role || $("discdept").value, department: $("discdept").value, lang, mode: D.mode });
  if (r.error) { toast(r.error); return; }
  D.session = r.session; D.stopped = false;
  $("discsetup").hidden = true; $("disctalk").hidden = false;
  $("disccaughttitle").textContent = D.mode === "kpi" ? "The KPI we're on" : "Understood from what you said";
  $("disctopicstitle").textContent = D.mode === "kpi" ? "Progress" : "Topics";
  if (D.mode === "kpi") { paintKpi(r.kpi); paintProgress(r.progress); } else paintCoverage(r.coverage);
  paintGaps();
  await discSay(r.say);
}

// Speak, then listen. Tapping the microphone while Vaani speaks stops her and listens at once.
async function discSay(text) {
  $("discq").textContent = text; $("discyou").textContent = "";
  D.talking = true; dmic("speaking"); dstate("Vaani is speaking… tap the microphone to interrupt");
  try { await window.vaani.speak(text, gender, lang, bestVoice()?.id); } catch {}
  D.talking = false;
  if (!D.stopped && window.discoveryOn && !D.listening) discListen();
}
function discListen() {
  if (D.listening) return;
  D.buffer = ""; D.listening = true; dmic("listening"); dstate("Listening… just talk");
  window.vaani.listenStart(lang, true);
}
window.vaani.onListen((m) => {
  if (!window.discoveryOn) return;
  if (m.type === "partial") $("discyou").textContent = m.text || "";
  else if (m.type === "final") D.buffer = m.text || "";
  else if (m.type === "error") { D.listening = false; dmic("idle"); dstate(m.message || "Voice problem. You can type instead."); }
  else if (m.type === "ended") {
    D.listening = false;
    const said = D.buffer.trim();
    if (!said) { dmic("idle"); dstate("I'm here when you're ready: tap the microphone and talk."); return; }
    discHandle(said);
  }
});

async function discHandle(text) {
  if (D.busy || !D.session) return;
  D.busy = true; dmic("working"); dstate("Thinking…"); $("discyou").textContent = text;
  const r = await window.vaani.discoveryTurn(D.session.id, `${D.session.id}-${Date.now()}-${++D.turn}`, text);
  D.busy = false;
  if (r.error && !r.say) { dstate(r.error); dmic("idle"); return; }
  if (D.mode === "kpi") { paintKpi(r.kpi, r.reviewed, r.gap); if (r.progress) paintProgress(r.progress); }
  else { paintCaught(r.facts || [], r.gap); if (r.coverage) paintCoverage(r.coverage); }
  paintGaps();
  if (r.status === "paused" || r.status === "finished") D.stopped = true;
  await discSay(r.say);
  if (r.status === "paused" || r.status === "finished") { dmic("idle"); dstate(r.status === "finished" ? "Finished. Everything is saved." : "Paused. Everything is saved; open Discovery again to continue."); }
}

// KPI walk-through: the KPI being checked, what happened to the last one, and progress by group.
const VERDICT = { confirm: "✓ Confirmed", correction: "✎ Corrected", answer: "✎ Definition given", dont_know: "Kept open", delegate: "Sent to someone", skip: "Skipped" };
function paintKpi(k, reviewed, gap) {
  const box = $("disccaught"); box.replaceChildren();
  if (reviewed && VERDICT[reviewed.intent]) box.append(el("p", "fine2", `${reviewed.name}: ${VERDICT[reviewed.intent]}${reviewed.note ? ` (“${reviewed.note}”)` : ""}${gap?.owner ? `, ${gap.owner} will be asked` : ""}`));
  if (!k) { box.append(el("p", "fine2", "No KPI left in this walk-through.")); return; }
  const card = el("div", `fact kpi ${k.status}`);
  card.append(el("span", "k", `${k.group} · ${k.status === "understood" ? "Vaani's understanding" : k.status === "assumed" ? "Vaani's best guess, to confirm" : "Needs a definition"}`), el("span", "kname", k.name), el("span", "v", k.understanding));
  card.append(el("span", "num", k.number ? `${k.number}  ·  as of ${k.as_of}` : k.missing ? `No number yet: ${k.missing}` : "No number until it is defined"));
  if (k.ask) card.append(el("span", "fine2", `Question: ${k.ask}`));
  box.append(card);
}
function paintProgress(groups) {
  const box = $("disctopics"); box.replaceChildren();
  for (const g of groups || []) {
    const done = g.confirmed + g.corrected, chip = el("div", `topic ${done === g.total ? "done" : done + g.waiting ? "part" : ""}`);
    chip.append(el("b", "", g.group), el("span", "", `${g.confirmed} right · ${g.corrected} corrected · ${g.waiting} waiting · ${g.open} to go`));
    box.append(chip);
  }
}
const fieldLabel = (id) => { for (const t of D.cov || []) for (const f of t.fields) if (f.id === id) return f.label; return id; };
function paintCaught(facts, gap) {
  const box = $("disccaught"); box.replaceChildren();
  if (!facts.length && !gap) { box.append(el("p", "fine2", "Nothing new from that answer.")); return; }
  for (const f of facts) {
    const row = el("div", `fact ${f.disputed ? "disputed" : ""}`);
    row.append(el("span", "k", `${fieldLabel(f.field)}${f.scope ? ` · ${f.scope}` : ""}`), el("span", "v", f.value));
    if (f.disputed) row.append(el("span", "fine2", "Someone else said something different: kept for review."));
    const ok = el("button", "ghost", "✓ Right"), edit = el("button", "ghost", "Change");
    ok.onclick = async () => { await window.vaani.discoveryConfirm(D.session.id, [f.n]); ok.textContent = "Confirmed"; ok.disabled = true; refresh(); };
    edit.onclick = () => {
      const inp = document.createElement("input"); inp.type = "text"; inp.value = f.value; const save = el("button", "ghost", "Save");
      save.onclick = async () => { if (!inp.value.trim()) return; await window.vaani.discoveryEdit(D.session.id, f.n, inp.value.trim()); row.querySelector(".v").textContent = inp.value.trim(); inp.remove(); save.remove(); refresh(); };
      row.append(inp, save); inp.focus();
    };
    const acts = el("div", "row"); acts.append(ok, edit); row.append(acts); box.append(row);
  }
  if (gap?.owner) box.append(el("p", "fine2", `Open question for ${gap.owner}: ${gap.question}`));
}
function paintCoverage(cov) {
  D.cov = cov; const box = $("disctopics"); box.replaceChildren();
  for (const t of cov) {
    const req = t.fields.filter((f) => f.required), done = req.filter((f) => f.status === "confirmed").length, said = req.filter((f) => f.status === "proposed").length;
    const chip = el("div", `topic ${done === req.length ? "done" : done + said ? "part" : ""}`);
    chip.append(el("b", "", t.label), el("span", "", `${done} confirmed${said ? `, ${said} said` : ""} of ${req.length}`));
    box.append(chip);
  }
}
async function paintGaps() {
  const s = await window.vaani.discoveryState(D.session?.id);
  const box = $("discgaps"); box.replaceChildren();
  if (!s.gaps.length) box.append(el("p", "fine2", "Nobody yet."));
  for (const g of s.gaps) box.append(el("p", "gap", `${g.owner_name || "Someone (not named yet)"}: ${g.question}`));
}
async function refresh() { const s = await window.vaani.discoveryState(D.session?.id); if (s.coverage) paintCoverage(s.coverage); }

$("discbtn").onclick = discOpen;
$("closedisc").onclick = discClose;
$("discws").onchange = (e) => { $("discname").hidden = !!e.target.value; };
$("discgo").onclick = discStart;
$("discmic").onclick = () => {
  if (D.talking) { window.vaani.speakStop(); D.talking = false; D.stopped = false; discListen(); return; }
  if (D.listening) { window.vaani.listenStop(); return; }
  if (!D.busy) { D.stopped = false; discListen(); }
};
$("discread").onclick = () => { if (D.listening) window.vaani.listenStop(); window.vaani.speakStop(); discHandle("Read it back please."); };
$("discpause").onclick = () => { if (D.listening) window.vaani.listenStop(); window.vaani.speakStop(); discHandle("Let's pause here."); };
$("disctype").onclick = () => { $("disctypebox").hidden = !$("disctypebox").hidden; if (!$("disctypebox").hidden) $("disctext").focus(); };
const discSend = () => { const t = $("disctext").value.trim(); if (!t) return; $("disctext").value = ""; if (D.listening) window.vaani.listenStop(); window.vaani.speakStop(); discHandle(t); };
$("discsend").onclick = discSend;
$("disctext").addEventListener("keydown", (e) => { if (e.key === "Enter") discSend(); });
