// Needs you: the questions Voice to Tick's agents ask about tasks this person gave from Vaani ("Ravi asks to move
// it to Monday. Accept?"), on the home screen with one button per answer, and read out one by one when the person
// says "what needs me". Shown only when Vaani is signed in to Voice to Tick; otherwise nothing here appears.
// Uses $, el, toast, speak, setState, listen, showHome and the conversation state from renderer.js, and the
// words in needs-words.js.
const NW = window.NeedsWords;
let needsNow = { connected: false, items: [] }, needsSaid = "", needsAt = 0, needsBusy = false;
let needsVoice = null; // while Vaani reads the questions out: the one being read, the ones skipped, and until when "yes" answers it
let needsQuiet = false; // while Vaani reads one out the microphone waits, so its own words are never taken as the answer

async function needsRefresh() {
  try { needsNow = await window.vaani.needsList(); } catch { needsNow = { connected: false, items: [] }; }
  needsAt = Date.now(); needsPaint();
  return needsNow;
}
function needsPaint() {
  const n = needsNow.connected ? needsNow.items.length : 0;
  $("needsbtn").hidden = !n; $("needsbtn").title = `Needs you · ${n}`; $("needscount").textContent = String(n);
  $("needsnote").hidden = needsNow.available !== false;
  const slot = $("needsslot"); if (slot) slot.replaceChildren(...needsCard());
}
function needsCard() {
  const { connected, items = [], error } = needsNow;
  if (!connected || (!items.length && !error && !needsSaid)) return [];
  const c = el("div", "card needs");
  const head = el("div", "wallhead"); head.append(el("span", "eyebrow", items.length ? `Needs you · ${items.length}` : "Needs you"));
  if (items.length) { const read = el("button", "ghost", "Read them out"); read.onclick = () => needsStart({ talk: true }); head.append(read); }
  c.append(head);
  if (needsSaid) c.append(el("p", "said", needsSaid));
  if (error) c.append(el("p", "fine2", error));
  else if (!items.length) c.append(el("p", "fine2", "Nothing else needs you right now."));
  for (const it of items) c.append(needsRow(it));
  if (items.length) c.append(el("p", "fine2", "Questions from Voice to Tick about tasks you gave. Tap an answer, or say “what needs me”."));
  return [c];
}
function needsRow(it) {
  const row = el("div", `need${it.kind === "mailbox" ? " mailbox" : ""}${needsVoice?.item?.id === it.id ? " reading" : ""}`);
  const about = [it.agent, it.taskTitle, it.forName ? `for ${it.forName}` : ""].filter(Boolean).join(" · ");
  if (about) row.append(el("span", "fine2", about));
  row.append(el("div", "needq", it.question));
  if (it.detail) row.append(el("p", "fine2", it.detail));
  const btns = el("div", "needbtns");
  // Nobody is emailed about their tasks until a mailbox is connected: the way there comes first.
  if (it.kind === "mailbox") { const go = el("button", "primary", "Connect my mailbox"); go.onclick = needsAccount; btns.append(go); }
  it.options.forEach((o, i) => {
    const b = el("button", i === 0 && it.kind !== "mailbox" && it.options.length > 1 ? "primary" : "ghost", o.label);
    b.onclick = async () => {
      for (const x of btns.querySelectorAll("button")) x.disabled = true;
      const r = await needsAnswer(it, o);
      if (r.ok && speakOn) speak(r.said);
    };
    btns.append(b);
  });
  row.append(btns);
  return row;
}
/** Sends one answer, shows Voice to Tick's sentence ("Paint the shop front is now due Mon 7 Dec.") and refreshes. */
async function needsAnswer(it, o) {
  let r;
  try { r = await window.vaani.needsAnswer(it.id, o.key); } catch { r = { ok: false, error: "Vaani could not send that answer. Try again." }; }
  if (r.ok) needsSaid = r.said;
  toast(r.ok ? r.said : r.error);
  await needsRefresh();
  return r;
}
async function needsAccount() {
  const ok = await window.vaani.needsAccount();
  toast(ok ? "Voice to Tick is opening in your browser. Under Account, connect your Outlook or Gmail once." : "Sign in to Voice to Tick under Settings first.");
}
$("needsbtn").onclick = async () => { await showHome(); $("needsslot")?.scrollIntoView({ block: "start", behavior: "smooth" }); };
// Fresh when the home screen shows (renderer.js), every five minutes, on coming back to Vaani, and after Settings.
setInterval(() => { if (person && !$("main").hidden) needsRefresh(); }, 5 * 60 * 1000);
window.addEventListener("focus", () => { if (person && !$("main").hidden && Date.now() - needsAt > 60 * 1000) needsRefresh(); });
for (const id of ["settingsbtn", "closesettings"]) $(id).addEventListener("click", needsRefresh);
$("settings").addEventListener("click", (e) => { if (e.target.id === "settings") needsRefresh(); });

// ---------- by voice: "what needs me", then yes / no / first / second / a name, "next" to skip ----------
/** Something the person said or typed: true when it was about the agents' questions and is dealt with here. */
async function needsHeard(text) {
  try {
    if (needsVoice && Date.now() > needsVoice.until) needsEnd(); // "yes" long after a question was read does not answer it
    if (!needsVoice) return NW.wantsNeeds(text) ? await needsStart() : false;
    if (needsBusy) { toast("One moment…"); return true; }
    const it = needsVoice.item, h = NW.heardChoice(text, it.options);
    if (!h) {
      if (String(text).trim().split(/\s+/).length > 4) { needsEnd(); return false; } // a whole new question: answer it as usual
      await needsSay(`Sorry, I didn't catch that. ${NW.choicesSpoken(it)}`, "Say yes, no, a name, or next"); return true;
    }
    if (h.stop) { needsEnd(); await needsSay("Okay. The rest stay on your home screen."); return true; }
    if (h.again) { await needsSay(NW.readOut(it), "Say yes, no, a name, or next"); return true; }
    let said = "";
    if (h.skip) needsVoice.skipped.add(it.id);
    else {
      needsBusy = true; setState("Telling Voice to Tick…");
      const r = await needsAnswer(it, h).finally(() => { needsBusy = false; });
      said = r.ok ? r.said : r.error;
    }
    await needsNext(said);
    return true;
  } catch { needsEnd(); return false; }
}
/** Reads the questions out from the first one. Without Voice to Tick it is an ordinary question (false). */
async function needsStart({ talk = false } = {}) {
  setState("Checking what needs you…");
  const r = await needsRefresh();
  if (!r.connected || r.available === false) { setState(SAY_IT[lang] || SAY_IT["en-IN"]); return false; }
  // From the "Read them out" button: answer by voice too, as after tapping the microphone.
  if (talk && !conversation) { conversation = true; $("mic").classList.add("convo"); }
  if (r.error) { await needsSay(r.error); return true; }
  if (!r.items.length) { await needsSay("Nothing needs you right now."); return true; }
  needsVoice = { item: null, skipped: new Set(), until: 0 };
  await needsNext("", true);
  return true;
}
async function needsNext(said = "", first = false) {
  const left = needsNow.items.filter((x) => !needsVoice.skipped.has(x.id));
  if (needsNow.error || !left.length) {
    const kept = needsVoice.skipped.size;
    needsEnd();
    const end = needsNow.error || (kept ? `That's all for now. ${kept === 1 ? "The one you skipped stays" : `The ${kept} you skipped stay`} on your home screen.` : "That's all for now.");
    await needsSay([said, end].filter(Boolean).join(" "));
    return;
  }
  needsVoice.item = left[0]; needsVoice.until = Date.now() + 3 * 60 * 1000;
  needsPaint(); // marks the one being read
  await needsSay([said, NW.readOut(left[0], { first, left: left.length })].filter(Boolean).join(" "), "Say yes, no, a name, or next");
}
function needsEnd() { needsVoice = null; needsPaint(); }
/** Says it (or shows it, with speech off), then listens again in a conversation, with nothing of its own words kept. */
async function needsSay(text, state) {
  setState(needsVoice ? "Reading what needs you…" : text.length <= 60 ? text : "");
  needsQuiet = true;
  try { if (speakOn) await speak(text); else toast(text); } finally { needsQuiet = false; }
  setState(state || (text.length <= 60 ? text : SAY_IT[lang] || SAY_IT["en-IN"]));
  if (conversation && !listening && !busy) listen(true);
}
