// Vaani screen logic: voice in, ask the brain, draw the answer, speak it. Plus a pinned home wall,
// sharing, languages, meeting mode and a morning brief that plays by itself once a day.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const LABELS = { target_progress: "target progress", budget_vs_actual: "budget", sales_summary: "sales summary", why_did_it_move: "what moved", branch_rank: "branch ranking", top_list: "top list", lost_customers: "customers who went quiet", customer_history: "customer history", daily_sales: "daily sales", watchdog: "watchdog checks",
  stock_summary: "stock on hand", stock_cover: "stock cover", internal_transfers: "transfers", service_scorecard: "service scorecard" };
const SAY_IT = { "en-IN": "Ask Vaani", "hi-IN": "वाणी से पूछिए" };

let person = null, busy = false, listening = false, buffer = "", chart = null;
let speakOn = store.get("speakOn", true), lang = store.get("lang", "en-IN"), meeting = false, current = null;
const turns = [], notes = [];

// ---------- sign-in ----------
// Suggested questions and morning briefs come from the company pack, with the sign-in list.
let SUGGEST = {}, BRIEF = {};
window.vaani.people().then(({ people, coming, suggest, brief }) => {
  SUGGEST = suggest || {}; BRIEF = brief || {};
  for (const p of people) {
    const b = el("button"); b.append(el("b", "", p.label), el("span", "", p.scope));
    b.onclick = () => signIn(p); $("people").append(b);
  }
  if (coming?.length) {
    $("people").append(el("span", "eyebrow comingtitle", "Coming next"));
    for (const c of coming) { const d = el("div", "coming"); d.append(el("b", "", c.label), el("span", "", c.why)); $("people").append(d); }
  }
});
async function signIn(p) {
  person = p; turns.length = 0; current = null;
  window.vaani.warm(p.id); // start this person's assistant now, so the first question is quick
  if (BRIEF[p.id]) window.vaani.prepareBrief(p.id, BRIEF[p.id], lang); // and have the morning brief ready on tap
  window.vaani.prepareVoice(lang, gender); // record the instant replies in this voice
  $("signin").hidden = true; $("main").hidden = false;
  $("personchip").textContent = `${p.label} · ${p.scope}`;
  const t = $("try"); t.replaceChildren(el("span", "eyebrow", "Try asking"));
  for (const q of SUGGEST[p.id] || []) { const b = el("button", "", q); b.onclick = () => { showTranscript(q, ""); ask(q); }; t.append(b); }
  $("historybox").replaceChildren(el("span", "eyebrow", "Earlier today")); $("historybox").hidden = true;
  await showHome();
  // Vaani shows Today without a word; it reads it out at sign-in only if the person turned that on in Settings.
  const today = new Date().toISOString().slice(0, 10), seen = store.get("briefSeen", {});
  if ($("autobrief").checked && seen[p.id] !== today) { seen[p.id] = today; store.set("briefSeen", seen); setTimeout(() => todayRead(true), 600); }
}
function playBrief() { showTranscript("Morning brief", ""); ask(BRIEF[person.id], "Your morning brief", { brief: true }); }
$("briefbtn").onclick = playBrief;
$("switchbtn").onclick = () => { stopSpeaking(); if (busy) window.vaani.cancel(); $("main").hidden = true; $("signin").hidden = false; };
$("homebtn").onclick = () => showHome();
$("speakbtn").onclick = () => { speakOn = !speakOn; store.set("speakOn", speakOn); paintSpeak(); if (!speakOn) stopSpeaking(); };
function paintSpeak() {
  const b = $("speakbtn"); b.setAttribute("aria-pressed", String(speakOn)); b.classList.toggle("on", speakOn);
  b.title = speakOn ? "Vaani speaks its answers (click to stay quiet)" : "Vaani stays quiet (click to hear answers)";
  b.querySelector("use")?.setAttribute("href", speakOn ? "#i-spk" : "#i-mute");
}
paintSpeak();
$("autobrief").checked = store.get("autoToday", false); // off unless the person asks for it: Vaani speaks when asked
$("autobrief").onchange = () => store.set("autoToday", $("autobrief").checked);

// ---------- data freshness: the morning copy ----------
function paintData(i) {
  const c = $("datachip");
  if (i.state === "syncing") { c.className = "datachip busy"; c.textContent = i.step === "month" ? `Updating data… ${i.month}` : "Updating data…"; return; }
  if (!i.exists) { c.className = "datachip warn"; c.textContent = "Data: live only"; return; }
  const at = new Date(i.synced_at), today = new Date().toDateString() === at.toDateString();
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const old = Date.now() - at.getTime() > 20 * 3600 * 1000;
  c.className = "datachip " + (old ? "warn" : "ok");
  c.textContent = `Data: ${today ? `today ${time}` : at.toLocaleDateString([], { day: "numeric", month: "short" })}${i.syncing ? " · updating" : ""}`;
  c.title = `Sales up to ${i.data_as_of}. Answers come from this copy in about a second, even without the VPN. Click to refresh now.`;
  if (i.state === "failed" && i.error) toast(i.error);
  if (i.state === "ready") toast("Data copy refreshed.");
}
window.vaani.onData((i) => { paintData(i); if (i.state === "ready" && person) todayPaint(true); });
window.vaani.dataInfo().then(paintData);
setInterval(() => window.vaani.dataInfo().then(paintData), 60 * 60 * 1000); // re-check every hour; refreshes when stale
$("datachip").onclick = () => { window.vaani.dataRefresh(); paintData({ state: "syncing" }); };

// ---------- Settings: voice service, ElevenLabs key and voices ----------
async function paintVtt() {
  const v = await window.vaani.vttStatus();
  $("vtturl").value = v.url;
  $("vttstatus").textContent = v.connected ? `Connected as ${v.me?.name || "you"}${v.me?.role ? " (" + v.me.role + ")" : ""}${v.me?.company ? ", " + v.me.company : ""}. Say things like “Give Ravi both cases by Friday”.` : "Not connected. Vaani creates and follows up tasks in Voice to Tick once you sign in.";
  $("vttsignout").hidden = !v.connected;
  $("vttdemo").hidden = v.connected || !v.demoAvailable;
}
$("vttsignin").onclick = async () => {
  $("vttstatus").textContent = "Signing in to Voice to Tick…";
  const r = await window.vaani.vttSignIn($("vtturl").value, $("vttemail").value, $("vttpass").value, $("vttcode").value);
  $("vttpass").value = ""; $("vttcode").value = "";
  if (!r.ok) { $("vttstatus").textContent = r.error; return; }
  paintVtt(); toast("Connected to Voice to Tick.");
};
$("vttdemo").onclick = async () => { const r = await window.vaani.vttDemo($("vtturl").value || "http://localhost:8787"); if (!r.ok) { $("vttstatus").textContent = r.error; return; } paintVtt(); toast("Connected to the Voice to Tick demo."); };
$("vttsignout").onclick = async () => { await window.vaani.vttSignOut(); paintVtt(); };
// Which brain answers: Claude, or the company's own model server.
async function paintOwn(note) {
  const o = await window.vaani.ownGet();
  $("br-claude").checked = o.brain !== "own"; $("br-own").checked = o.brain === "own";
  $("ownurl").value = o.url.replace(/\/v1$/, ""); $("ownmodel").value = o.model; $("ownkey").value = "";
  const n = (await window.vaani.exampleCount()).count;
  $("examplecount").textContent = n ? `${n} answer${n === 1 ? "" : "s"} marked correct so far, saved on this Mac to teach our own model later.` : "No answers marked correct yet. Press “✓ Correct answer” under a right answer to save it as a training example.";
  $("ownstatus").textContent = note || (o.url ? `Saved: ${o.model}${o.hasKey ? ", access key stored encrypted on this Mac" : ", no access key"}. ${o.brain === "own" ? "Vaani is using our own model." : "Vaani is using Claude."}` : "No server saved yet. Paste the address and access key IT gives you, then Save.");
}
$("ownsave").onclick = async () => {
  $("ownstatus").textContent = "Checking the server…";
  const r = await window.vaani.ownSave($("ownurl").value, $("ownmodel").value, $("ownkey").value);
  $("ownkey").value = "";
  if (!r.ok) { $("ownstatus").textContent = r.error; return; }
  paintOwn(r.removed ? "Server removed. Vaani uses Claude." : `Server checked and saved: ${r.model}. Choose “Our own model” above to use it, or press Test.`);
};
$("owntest").onclick = async () => {
  $("ownstatus").textContent = "Asking the model a tiny question…";
  const r = await window.vaani.ownTest();
  $("ownstatus").textContent = r.ok ? `Working. ${r.model} answered “${r.reply}” in ${(r.ms / 1000).toFixed(1)} seconds.` : r.error;
};
$("showexamples").onclick = () => window.vaani.showExamples();
for (const id of ["br-claude", "br-own"]) $(id).addEventListener("change", async () => {
  const r = await window.vaani.ownUse($("br-own").checked ? "own" : "claude");
  if (!r.ok) { toast(r.error); $("br-claude").checked = true; return; }
  toast($("br-own").checked ? "Vaani now answers with our own model." : "Vaani now answers with Claude.");
  if (person) window.vaani.warm(person.id); // start the newly chosen brain now
  paintOwn();
});
async function openSettings() {
  paintOwn();
  paintVtt();
  const s = await window.vaani.settings();
  $("pv-ms").checked = s.provider !== "elevenlabs"; $("pv-el").checked = s.provider === "elevenlabs";
  $("keystatus").textContent = s.hasKey ? "A key is saved, stored encrypted on this Mac. Paste a new one to replace it, or save an empty box to remove it." : "No key saved yet.";
  $("elmodel").value = s.el.model || "eleven_flash_v2_5";
  $("elkey").value = "";
  await loadElVoices(s);
  $("settings").hidden = false;
}
async function loadElVoices(s) {
  s = s || await window.vaani.settings();
  for (const id of ["elfemale", "elmale"]) $(id).replaceChildren(el("option", "", s.hasKey ? "Loading voices…" : "Save a key first"));
  if (!s.hasKey) return;
  const r = await window.vaani.elVoices();
  if (r.error) { $("keystatus").textContent = r.error; return; }
  for (const [id, g] of [["elfemale", "female"], ["elmale", "male"]]) {
    const sel = $(id); sel.replaceChildren();
    // Instantly cloned voices need a paid ElevenLabs plan: list them last and say so.
    const score = (v) => (v.category === "cloned" ? -10 : 0) + (v.gender === g ? 4 : 0) + (/indian|hindi/i.test(v.accent + v.name) ? 2 : 0);
    const sorted = [...r.voices].sort((a, b) => score(b) - score(a));
    for (const v of sorted) { const o = el("option", "", `${v.name}${v.accent ? " · " + v.accent : ""}${v.gender ? " · " + v.gender : ""}${v.category === "cloned" ? " · needs paid plan" : ""}`); o.value = v.id; sel.append(o); }
    if (s.el[g]) sel.value = s.el[g];
  }
}
async function saveVoiceChoice() {
  await window.vaani.saveSettings({ provider: $("pv-el").checked ? "elevenlabs" : "microsoft", el: { female: $("elfemale").value || undefined, male: $("elmale").value || undefined, model: $("elmodel").value } });
  window.vaani.prepareVoice(lang, gender); // re-record the instant replies in the new voice
}
$("settingsbtn").onclick = openSettings;
$("closesettings").onclick = () => { $("settings").hidden = true; };
$("settings").addEventListener("click", (e) => { if (e.target.id === "settings") $("settings").hidden = true; });
for (const id of ["pv-ms", "pv-el", "elfemale", "elmale", "elmodel"]) $(id).addEventListener("change", async () => {
  if (id === "pv-el" && !(await window.vaani.settings()).hasKey) { toast("Save your ElevenLabs key first."); $("pv-ms").checked = true; return; }
  await saveVoiceChoice(); toast("Voice saved.");
});
$("savekey").onclick = async () => {
  $("keystatus").textContent = "Checking the key with ElevenLabs…";
  const r = await window.vaani.saveElKey($("elkey").value);
  $("elkey").value = "";
  if (!r.ok) { $("keystatus").textContent = r.error; return; }
  $("keystatus").textContent = r.removed ? "Key removed. Vaani uses the Microsoft voices." : "Key saved and checked. It is stored encrypted on this Mac.";
  if (!r.removed) { $("pv-el").checked = true; await loadElVoices(); await saveVoiceChoice(); }
};
for (const [btn, sel] of [["testfemale", "elfemale"], ["testmale", "elmale"]]) $(btn).onclick = async () => {
  if (!$(sel).value) return toast("Save a key and pick a voice first.");
  const r = await window.vaani.elTest($(sel).value, $("elmodel").value, lang);
  if (!r.ok) toast(r.error);
};

// ---------- languages ----------
window.vaani.languages().then((list) => {
  const sel = $("langsel"); sel.replaceChildren();
  for (const l of list) { const o = el("option", "", l.name); o.value = l.id; sel.append(o); }
  if (!list.some((l) => l.id === lang)) lang = list[0]?.id || "en-IN";
  sel.value = lang; setState(SAY_IT[lang] || SAY_IT["en-IN"]);
});
$("langsel").onchange = () => { lang = $("langsel").value; store.set("lang", lang); pickVoice(); window.vaani.prepareVoice(lang, gender); setState(SAY_IT[lang] || SAY_IT["en-IN"]); };

// ---------- meeting mode ----------
$("meetbtn").onclick = () => {
  meeting = !meeting; enrolling = null;
  document.body.classList.toggle("meeting", meeting);
  $("meetbtn").setAttribute("aria-pressed", String(meeting));
  $("meetbtn").classList.toggle("on", meeting); $("meetbtn").title = meeting ? "Meeting mode is on (click to leave)" : "Meeting mode";
  $("notes").hidden = !meeting;
  if (chart) chart.resize();
};
// In meeting mode Vaani listens to the whole discussion: what people say goes into the meeting notes and is not
// answered. Vaani answers only when called by name ("Vaani, what are the actions?"), and then the brain also gets
// what was said so far, so it can pick out the actions and suggest who should do each one.
const WAKE = /^\s*(hey\s+|ok(ay)?\s+|hi\s+|so\s+)?(vaani|vani|wani|bani|vanee|वाणी|वानी|वाणि)\b[\s,.:!?-]*/i;
const meetingLog = [];
function meetingHeard(text, who) {
  meetingLog.push({ at: new Date(), text, who });
  const li = el("li", "heard"); li.append(el("span", "nt", new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("span", "", who ? `${who.name}: ${text}` : text));
  $("noteslist").append(li); li.scrollIntoView?.({ block: "nearest" });
  setState(lang === "hi-IN" ? "नोट कर लिया…" : "Noted. Say “Vaani, …” to ask me.");
}
function addNote(entry) {
  notes.push({ at: new Date(), who: person.label, q: entry.question, a: entry.spec.headline || "" });
  const li = el("li"); li.append(el("span", "nt", new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("b", "", entry.question), el("span", "", entry.spec.headline || ""));
  $("noteslist").append(li);
}
$("copynotes").onclick = async () => {
  const text = [...meetingLog.map((m) => ({ at: m.at, line: `${m.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}  ${m.who ? m.who.name + ": " : ""}${m.text}` })),
    ...notes.map((n) => ({ at: n.at, line: `${n.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}  Q: ${n.q}\n       A: ${n.a}` }))].sort((a, b) => a.at - b.at).map((x) => x.line).join("\n\n");
  try { await navigator.clipboard.writeText(`Meeting notes (Vaani, ${new Date().toLocaleDateString()})\n\n${text}`); toast("Notes copied. Paste them into Teams, email or Word."); }
  catch { toast("Could not copy the notes."); }
};

// ---------- voice in: a hands-free conversation you can interrupt ----------
// Tap the microphone once: Vaani listens, notices when you pause, answers, then listens again.
// While Vaani talks the ordinary microphone is closed, so it never hears its own voice from the speakers and takes it
// for you; it opens again the moment Vaani stops. Tapping the microphone, Space or Esc cuts Vaani off at once.
// "Cut in by talking" (Settings): in a conversation Vaani's voice is played with the Mac's echo cancellation and the
// microphone stays open, so just talking over Vaani stops it and your words become the next question (main.js).
// Holding Space still works for one question.
let conversation = false, handsFree = store.get("handsFree", true), autoTurn = false;
let bargeIn = store.get("bargeIn2", true); // talk over Vaani to stop it (echo-cancelled, so speakers are fine)
let drop = false; // the listen that was open when Vaani started talking: whatever it caught is Vaani's own voice
$("bargein").checked = bargeIn;
$("bargein").onchange = () => { bargeIn = $("bargein").checked; store.set("bargeIn2", bargeIn); };
let quickEnd = null; // ends the listen early after a complete greeting
let talking = false, heard = "", pending = null; // heard = everything Vaani said while this listen was open
// People pause in the middle of a sentence. Words heard while Vaani is still working on (or saying) the answer to
// the last question, within a few seconds of it, may be the rest of that sentence: they are sent together with the
// earlier words, and the brain or the tidy-up step decides whether they finish it or start a new question.
const GOES_ON = 15000;
let lastTurn = null, heardAlt = "", heardWho = null, bargedFrom = null, pendingMore = {};
// A sentence that stops on a joining word ("how is revenue doing in the…", "pichle 6 mahine ka…") is not finished:
// Vaani says nothing, keeps listening, and joins what comes next; with nothing more, it answers what it has.
const UNFINISHED = /(^|\s)(the|a|an|of|in|on|at|for|to|and|or|but|with|from|by|about|my|our|their|is|are|was|were|than|between|this|that|these|last|next|past|पिछले|ka|ki|ke|mein|main|aur|se|ko|par|ya|wala|wali|का|की|के|में|और|से|को|पर|या|वाला|वाली)[\s.?!,।…]*$/i;
let partialStart = null;
const BYE = /^(stop|bye|goodbye|thank you|thanks|that's all|that is all|बस|धन्यवाद|शुक्रिया)[.!\s]*$/i;
// Telling the person's words from Vaani's own voice lives in voice-logic.js, shared with the tests.
const novelWords = (text) => VoiceLogic.novelWords(text, heard);
const stripEcho = (text) => VoiceLogic.stripEcho(text, heard);
window.vaani.onSpeak((s) => {
  if (window.discoveryOn) return; // Discovery has its own conversation
  if (s.state === "start") {
    talking = true; heard += " " + (s.text || "");
    if (listening) { drop = true; window.vaani.listenStop(); }
  } else if (s.state === "end") {
    talking = false; quietSince = Date.now();
    // The person cut in: what is heard next starts with Vaani's last words, which are stripped. Otherwise the
    // microphone was closed while Vaani talked, so nothing heard next can be its own voice: the person repeating
    // Vaani's words ("good morning", "Moonstone") must not be thrown away as echo.
    if (!listening) heard = "";
    // The microphone opens again once Vaani stops, unless it is still working on an answer (that answer is
    // spoken next, and the conversation listens again after it).
    // While it is still working on an answer, the microphone stays open for the rest of the person's sentence.
    if (conversation && !needsQuiet && (!busy || bargeIn)) setTimeout(() => { if (conversation && (!busy || bargeIn) && !talking && !voiceQueued && !listening) listen(true, true); }, 350);
  }
});
let voiceQueued = 0; // speech asked for but maybe still being prepared (ElevenLabs takes a few seconds)
function interrupt() {
  if (!talking && !voiceQueued) return;
  stopSpeaking(); talking = false; voiceQueued = 0; // also cancels a voice still being prepared
  setState(lang === "hi-IN" ? "जी, बोलिए…" : "Go ahead, I'm listening…");
}
window.vaani.onListen((m) => {
  if (window.discoveryOn) return; // Discovery has its own conversation
  if (m.type === "ready" && m.barge) { cutShort = true; voiceQueued = 0; bargedFrom = lastTurn && Date.now() - lastTurn.at < GOES_ON ? lastTurn.text : null; } // talked over Vaani: say no more of this answer
  if (m.type === "ready") { listening = true; setMic(busy && !talking ? "working" : "listening"); if (!talking) setState(lang === "hi-IN" ? "सुन रही हूँ…" : needsVoice ? "Listening… say yes, no, a name, or next" : conversation ? "Listening… just talk" : "Listening…"); }
  else if (m.type === "partial") {
    if (drop) return;
    if (talking) return; // the ordinary microphone is closed while Vaani talks
    showTranscript(heard ? stripEcho(m.text) : m.text, "");
    // A short reply like "I'm fine, thanks" or "great" needs no long wait for more words: answer after a short
    // pause, like a person would. Greetings keep the usual wait, because the real question often follows them
    // ("Good morning. How were sales yesterday?") and speech shows the words after a pause late.
    clearTimeout(quickEnd);
    const st = SmallTalk.reply(m.text, { lang, after: lastSmall });
    if (st && (st.kind === "fine" || st.kind === "nice")) quickEnd = setTimeout(() => { if (listening && !talking) window.vaani.listenStop(); }, 1200);
  }
  else if (m.type === "final") { buffer = m.text || ""; heardAlt = m.apple || ""; heardWho = m.speaker || null; }
  else if (m.type === "error") { setState("Voice problem"); showError(m.message); endConversation(); }
  else if (m.type === "ended") {
    listening = false; clearTimeout(quickEnd);
    if (drop) { drop = false; buffer = ""; return; } // closed because Vaani started talking: nothing here is the person's
    const raw = buffer.trim(), said = heard ? stripEcho(raw) : raw;
    heard = talking ? heard : "";
    if (said) showTranscript(said, "");
    if (!said && partialStart) { const p = partialStart; partialStart = null; heardSomething(p, { alt: heardAlt }); return; } // nothing more came: answer what was said
    if (!said) {
      if (conversation && (raw || talking || busy)) { if (!talking && !busy) setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 200); return; } // only heard itself: keep listening
      setMic(busy ? "working" : "idle");
      if (conversation && meeting) { setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 150); return; } // a meeting has silences: keep listening
      if (conversation) endConversation("Tap the microphone to talk again."); else if (!busy) setState(SAY_IT[lang] || SAY_IT["en-IN"]);
      return;
    }
    if (partialStart) { const p = partialStart; partialStart = null; heardSomething(said, { prev: p, alt: heardAlt }); return; } // the rest of the unfinished sentence
    if (conversation && !busy && !talking && UNFINISHED.test(said)) { partialStart = said; showTranscript(said + " …", ""); setTimeout(() => { if (conversation && !listening) listen(true, true); }, 50); return; }
    if (conversation && BYE.test(said)) { interrupt(); endConversation(); needsEnd(); window.vaani.filler(/^(thank|thanks|धन्यवाद|शुक्रिया)/i.test(said) ? "thanks" : "bye", lang, gender); return; }
    if (busy && lastTurn && Date.now() - lastTurn.at < GOES_ON) { pending = said; pendingMore = { prev: lastTurn.text, alt: heardAlt }; interrupt(); window.vaani.cancel(); return; } // the rest of the last sentence
    if (busy) { pending = said; pendingMore = { alt: heardAlt }; interrupt(); window.vaani.cancel(); setState(lang === "hi-IN" ? "जी…" : "Okay…");
      setTimeout(() => { if (busy && pending === said) { busy = false; pending = null; const more = pendingMore; pendingMore = {}; heardSomething(said, more); } }, 5000); // nothing came back from the stop: answer the new question anyway
      return; } // asked something new while the last answer was being worked out: drop that one and answer this
    const prev = bargedFrom; bargedFrom = null;
    heardSomething(said, { prev, alt: heardAlt, who: heardWho });
  }
});
function listen(auto, keepTalking = false) {
  if (listening || drop) return;
  if (keepTalking && (talking || voiceQueued)) return; // the microphone stays closed while Vaani talks
  if (!keepTalking) { stopSpeaking(); talking = false; heard = ""; }
  buffer = ""; if (!keepTalking) showTranscript("", "");
  if (!talking) setState("Opening the microphone…");
  setMic("listening"); autoTurn = auto; window.vaani.listenStart(lang, auto);
}
function startListening() { listen(false); }
function stopListening() { if (listening) { setState("Catching your last words…"); window.vaani.listenStop(); } }
// Heads-up (only when the person asked for it: "tell me what matters when I start"): at the start of a
// conversation, before listening, Vaani says the most important thing on Today and any late task, each at most once
// a day (later in the day only a task that has newly become late). Off by default: Vaani speaks only when asked.
let headsUp = store.get("headsUp", false);
const HEADSUP_ON = /\b(tell|give) me (what matters|the important things?|a heads[- ]?up)\b|\bheads[- ]?up (on|please)\b/i;
const HEADSUP_OFF = /\b(stop|don'?t|do not|no more)\b.*\b(telling me what matters|heads[- ]?ups?|telling me first)\b/i;
async function headsUpLine() {
  if (!headsUp || !person) return "";
  const day = new Date().toDateString(), said = store.get("headsUpSaid", {}); const done = said.day === day ? said.keys : [];
  const hi = lang === "hi-IN", out = [], keys = [];
  // The full heads-up once a day, at the first conversation; later only a task that has newly become late.
  const first = said.day !== day;
  if (first) try { const t = await todayLoad(); const f = (t?.action || [])[0]; if (f) { out.push(`${f.title}.`); keys.push("f:" + f.id); } } catch {}
  try {
    const late = (await window.vaani.lateTasks(person.id)).filter((x) => !done.includes("t:" + x.id));
    if (late.length) { const t = late[0], d = t.late_days;
      out.push(hi ? `${late.length} काम देर से चल रहे हैं${late.length > 1 ? ", सबसे पुराना" : ""}: ${t.title}, ${t.owner}, ${d} दिन।`
        : `${late.length === 1 ? "One task is" : `${late.length} tasks are`} late${late.length > 1 ? ", the oldest" : ""}: ${t.title}, ${t.owner}, ${d} day${d > 1 ? "s" : ""} overdue.`);
      keys.push(...late.map((x) => "t:" + x.id)); }
  } catch {}
  if (!out.length) return "";
  store.set("headsUpSaid", { day, keys: [...done, ...keys] });
  return hi ? `आपके पूछने से पहले: ${out.join(" ")} बताइए, क्या जानना है?` : `Before you ask: ${out.join(" ")} What would you like to know?`;
}
async function startConversation() {
  conversation = true; $("mic").classList.add("convo");
  const line = speakOn ? await headsUpLine() : "";
  if (line) { setState(line); speak(line); return; } // the microphone opens when the heads-up has been said
  listen(true);
}
function endConversation(msg) {
  conversation = false; $("mic").classList.remove("convo");
  if (listening) window.vaani.listenStop();
  if (!busy) setState(msg || (SAY_IT[lang] || SAY_IT["en-IN"]));
}
$("mic").onclick = () => {
  if (talking || voiceQueued) { interrupt(); if (!listening) listen(true, !needsQuiet); if (!conversation) { conversation = true; $("mic").classList.add("convo"); } return; } // cut Vaani off and listen
  if (busy) { window.vaani.cancel(); endConversation(); return; }
  if (conversation) { endConversation(); return; }
  if (listening) { stopListening(); return; }
  handsFree ? startConversation() : startListening();
};
let spaceDown = false;
window.addEventListener("keydown", (e) => {
  if (e.code === "Escape" && (talking || voiceQueued)) { e.preventDefault(); interrupt(); return; }
  if (e.code === "Space" && !e.repeat && !$("main").hidden && !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) { e.preventDefault(); spaceDown = true; endConversation(); startListening(); }
});
window.addEventListener("keyup", (e) => { if (e.code === "Space" && spaceDown) { e.preventDefault(); spaceDown = false; stopListening(); } });

$("typed").addEventListener("submit", (e) => { e.preventDefault(); const v = $("typedbox").value.trim(); if (!v) return; $("typedbox").value = ""; interrupt(); endConversation(); showTranscript(v, ""); if (busy) { pending = v; return; } heardSomething(v, { typed: true }); });
/** What the person said or typed: an answer to a Voice to Tick question being read out (needs.js), else a question. */
// A question about something on the Today screen ("tell me more about Moonstone", "the first one") carries that
// finding along, so Vaani knows exactly what is meant (today.js).
// Greetings and social talk ("good morning", "how are you?") get a reply at once, like a person (smalltalk.js).
// Vaani learns a person's voice from two sentences said out loud, so it can tell who is speaking in a meeting. The
// voiceprint stays on this computer (main.js, ../src/speaker.js).
// "my voice" is often misheard ("my boys", "my wise"), so "remember my …, I'm <name>" counts too.
const ENROL = /\b(?:remember|learn|save|recogni[sz]e)\s+my\s+(?:voice\b[,.]?\s*(?:(?:i am|i'm|this is|my name is|mera naam)\s+)?|\w+[,.]?\s*(?:i am|i'm|this is|my name is)\s+)([^.!?]*)/i;
let enrolling = null, enrolAt = 0;
async function enrol(text) {
  const again = () => { if (conversation) setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 150); };
  if (enrolling) {
    const r = await window.vaani.enrollVoice(enrolling.id, enrolling.name); const p = enrolling; enrolling = null;
    const say = r.ok ? `Got it, ${p.name.split(" ")[0]}. I'll recognise your voice in meetings now.` : r.error;
    setState(say); if (speakOn) await speak(say); again(); return;
  }
  const name = (text.match(ENROL)?.[1] || "").trim();
  let say;
  if (!name) say = "Please say your name too, for example: remember my voice, I'm Priya Nair.";
  else {
    const found = await window.vaani.findPerson(name);
    if (!found.length) say = `I can't find ${name} in the organisation.`;
    else if (found.length > 1 && !found.some((f) => f.name.toLowerCase() === name.toLowerCase())) say = `Did you mean ${found.slice(0, 2).map((f) => f.name).join(" or ")}? Please say your full name.`;
    else {
      const p = found.find((f) => f.name.toLowerCase() === name.toLowerCase()) || found[0];
      const r = await window.vaani.enrollVoice(p.id, p.name);
      if (r.ok) { enrolling = p; enrolAt = Date.now(); say = `Thanks, ${p.name.split(" ")[0]}. Please say one more sentence about your work, so I learn your voice well.`; }
      else say = r.error;
    }
  }
  setState(say); if (speakOn) await speak(say); again();
}
function heardSomething(text, more = {}) {
  // Switching the heads-up on or off by voice.
  if (HEADSUP_OFF.test(text) || HEADSUP_ON.test(text)) {
    headsUp = !HEADSUP_OFF.test(text); store.set("headsUp", headsUp);
    const say = headsUp ? (lang === "hi-IN" ? "ठीक है। बातचीत की शुरुआत में ज़रूरी बातें बता दूँगी।" : "Okay. When you start talking to me, I'll first tell you what matters, once a day.")
      : (lang === "hi-IN" ? "ठीक है, अब पहले से कुछ नहीं बताऊँगी।" : "Okay, I'll only speak when you ask.");
    setState(say); if (speakOn) speak(say); if (conversation) setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 600);
    return;
  }
  // The answer to Vaani's spoken offer.
  if (pendingOffer && Date.now() - pendingOffer.at < 20000 && !more.prev) {
    const o = pendingOffer; pendingOffer = null;
    if (YES.test(text.trim())) { showTranscript(text, ""); ask(o.ask, o.ask); return; }
    if (NO.test(text.trim())) { const say = lang === "hi-IN" ? "ठीक है।" : "Okay."; setState(say); if (speakOn) speak(say); if (conversation) setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 600); return; }
  }
  pendingOffer = null;
  // Learning a voice: "remember my voice, I'm Priya Nair", then one more sentence.
  if (enrolling && Date.now() - enrolAt > 30000) enrolling = null; // the second sentence never came
  if (!more.typed && (enrolling || ENROL.test(text))) { enrol(text); return; }
  if (meeting && !more.typed && !more.prev && !WAKE.test(text)) { // talk between people in the meeting: note it, keep listening
    meetingHeard(text, more.who);
    if (conversation) setTimeout(() => { if (conversation && !listening && !talking && !busy) listen(true, true); }, 150);
    return;
  }
  if (meeting) text = text.replace(WAKE, "").trim() || text;
  needsHeard(text).then((done) => {
    if (done) return;
    const st = !more.prev && SmallTalk.reply(text, { lang, after: lastSmall });
    lastSmall = st ? st.kind : null;
    if (st) { smallTalk(text, st); return; }
    ask(todayAbout(text), more.prev ? `${more.prev} … ${text}` : text, more);
    // In a conversation the microphone stays open while Vaani works, for the rest of a sentence said after a pause.
    if (conversation && bargeIn) setTimeout(() => { if (conversation && busy && !listening && !talking && !voiceQueued) listen(true, true); }, 300);
  });
}
// After an answer Vaani may offer one next step out loud ("Want me to see what's driving it?"); a plain "yes" (or
// "haan", "sure") within 20 seconds asks it, "no" lets it go. At most every other answer carries an offer.
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|please|please do|do it|yes please|haan|han|haa|ha|ji|haan ji|ji haan|bilkul|zaroor|theek hai|हाँ|हां|जी|जी हाँ|ज़रूर|बिल्कुल|ठीक है)[\s.!,]*(please|do it|go ahead|ji)?[\s.!]*$/i;
const NO = /^(no|nope|nah|not now|no thanks|no thank you|nahi|nahin|na|that's all|नहीं|नही|ना|बस)\b/i;
let pendingOffer = null, offeredLast = false;
let lastSmall = null; // what the last social reply was, so "great" after "how are you?" is an answer, not "nice"
async function smallTalk(text, st) {
  setState(st.say);
  turns.push({ role: "user", content: text }, { role: "assistant", content: JSON.stringify({ say: st.say }) });
  while (turns.length > 8) turns.shift();
  if (speakOn) await speak(st.say);
  if (st.kind === "night") { endConversation(st.say); return; }
  if (st.kind === "greet" && speakOn) { const line = await headsUpLine(); if (line) await speak(line); } // "good morning" also gets the heads-up
  // In a conversation the microphone opens again once Vaani stops talking (onSpeak); without speech, open it now.
  if (conversation && !speakOn) setTimeout(() => { if (conversation && !busy && !listening) listen(true, true); }, 250);
}

// ---------- asking ----------
let spokeEarly = false, saidSoFar = "", spokenWords = 0, cutShort = false, speech = Promise.resolve();
let aloud = []; // what Vaani said while thinking ("Let me look at Jaipur's dealer orders."), queued, never cut off
// Never a long silence while the brain works: after about 2.5 seconds of quiet Vaani says a short holding line
// ("Still going through the numbers."), at most twice per question.
let quietSince = Date.now(), holding = false, holdTimer = null;
function holdOn() {
  clearInterval(holdTimer); let holds = 0;
  holdTimer = setInterval(() => {
    if (!busy || spokeEarly || cutShort) { clearInterval(holdTimer); return; }
    if (!speakOn || talking || voiceQueued || listening || holding || holds >= 2 || Date.now() - quietSince < 2500) return;
    holds++; holding = true;
    window.vaani.filler("hold", lang, gender, bargeIn && conversation).finally(() => { holding = false; quietSince = Date.now(); });
  }, 400);
}
const MORE_ON_SCREEN = { "en-IN": "The rest is on your screen.", "hi-IN": "बाकी जानकारी स्क्रीन पर है।" };
// Says the next part of an answer, keeping the whole spoken answer to about fifty words (VoiceLogic.spoken).
function sayPart(text, append) {
  if (cutShort) return speech;
  const s = VoiceLogic.spoken(text, spokenWords);
  spokenWords = s.words; cutShort = s.cut;
  const say = [s.text, s.cut ? MORE_ON_SCREEN[lang] || MORE_ON_SCREEN["en-IN"] : ""].filter(Boolean).join(" ");
  return say ? speak(say, append) : speech;
}
let chatLane = false; // this answer is a conversation, not a figures question: "hmm, good question" instead of "let me check"
window.vaani.onProgress((p) => {
  if (p.stage === "route") { chatLane = p.lane === "chat"; if (chatLane) step("think", "Thinking…"); return; }
  if (p.stage === "aloud") { // thinking aloud while the brain works: spoken after whatever is playing
    if (!busy) return;
    step("think", p.text);
    if (speakOn && !spokeEarly && !cutShort && !aloud.includes(p.text)) { aloud.push(p.text); speech = speak(p.text, true); }
    return;
  }
  if (p.stage === "say") { // the spoken part is arriving before the chart: start talking now, a sentence at a time
    if (!speakOn || !busy) return;
    if (p.part === "rest") { if (spokeEarly && saidSoFar) { saidSoFar += " " + p.text; speech = sayPart(String(p.text), true); } return; }
    if (!spokeEarly) { spokeEarly = true; saidSoFar = String(p.text); step("speak", "Speaking…"); speech = sayPart(saidSoFar, aloud.length > 0 || holding); }
    return;
  }
  if (p.stage === "fetch") step("fetch", `Fetching ${LABELS[p.tool] || "numbers"}…`);
  else if (p.stage === "draw") step("draw", "Drawing…");
  else if (p.stage === "think" && !document.querySelector('#steps li[data-k="fetch"].on, #steps li[data-k="fetch"].done')) step("think", "Understanding…");
});
// What Vaani remembers of its last answer, so "only the South" or "now by branch" can change it.
function memoryOf(spec) {
  return JSON.stringify({ headline: spec.headline, chart: spec.chart ? { type: spec.chart.type, title: spec.chart.title, labels: spec.chart.labels } : null, table_columns: spec.table?.columns || null });
}
async function ask(question, shownAs, opts = {}) {
  question = question.trim(); if (!question || busy) return null;
  if (!person) { setState("Choose who you are first"); return null; } // heard on the sign-in screen: nobody to answer for yet
  busy = true; spokeEarly = !!opts.quiet; saidSoFar = ""; spokenWords = 0; cutShort = false; speech = Promise.resolve(); aloud = []; quietSince = Date.now(); chatLane = false;
  if (!opts.quiet) holdOn();
  if (!opts.quiet && !opts.fresh) lastTurn = { text: shownAs || question, at: Date.now() };
  setMic("working"); $("steps").hidden = false; resetSteps(); step("hear"); step("think", "Understanding…");
  // Say something at once ("Good morning, let me pull your brief…") instead of a silent wait.
  // A question that opens with a greeting gets the greeting back first ("Very good morning! Let me check that.").
  const hello = !opts.brief && SmallTalk.opener(shownAs || question, { lang });
  // Everyday questions are answered in well under a second (the fast lane): "let me check" only if it takes longer.
  if (speakOn && !opts.quiet) { if (hello) speech = speak(hello); else setTimeout(() => { if (busy && !spokeEarly && !listening && !aloud.length) speech = window.vaani.filler(opts.brief ? "brief" : chatLane ? "chat" : "question", lang, gender, bargeIn && conversation); }, 900); }
  if (hello) question = SmallTalk.withoutGreeting(question);
  // In a meeting the brain also gets what people said so far (the last 80 lines), to find actions and owners.
  const said = meeting && !opts.fresh && meetingLog.length ? `\n[Meeting so far, what people said in order (a speaker is named in brackets where Vaani recognised the voice, otherwise unknown):\n${meetingLog.slice(-80).map((m) => `- ${m.who ? `[${m.who.name} · id ${m.who.id}] ` : ""}${m.text}`).join("\n")}\n]` : "";
  // The Today items, in a line, so a conversation can refer to them.
  const ctx = typeof todayNow !== "undefined" && todayNow && !todayNow.error ? [...(todayNow.action || []), ...(todayNow.watch || [])].slice(0, 5).map((f) => f.title).join("; ") : "";
  const res = await window.vaani.ask(person.id, question + said, opts.fresh ? [] : turns, lang, !!opts.fresh, { alt: opts.alt, prev: opts.prev, ctx });
  busy = false; setMic("idle");
  if (res.cancelled) { setState("Stopped"); if (pending) { const q = pending, more = pendingMore; pending = null; pendingMore = {}; setTimeout(() => heardSomething(q, more), 50); } return null; }
  if (res.error) { setState("Could not answer"); showError(res.error); if (conversation) endConversation(); return null; }
  const entry = { question: shownAs || question, asked: question, spec: res.spec, receipts: res.receipts || [], tools: res.tools || [], at: Date.now() };
  if (opts.quiet) return entry;
  turns.push({ role: "user", content: question }, { role: "assistant", content: memoryOf(res.spec) });
  while (turns.length > 8) turns.shift();
  render(entry); addHistory(entry); if (meeting) addNote(entry);
  if (speakOn && res.spec.say && !spokeEarly && !aloud.includes(String(res.spec.say).trim())) { step("speak", "Speaking…"); speech = sayPart(String(res.spec.say), aloud.length > 0 || holding); }
  // Only the first sentence went out early: say the rest now.
  else if (speakOn && saidSoFar && String(res.spec.say || "").startsWith(saidSoFar) && res.spec.say.length > saidSoFar.length + 2) speech = sayPart(res.spec.say.slice(saidSoFar.length).trim(), true);
  // One next step offered out loud, at most every other answer; "yes" then asks it.
  const offer = res.spec.offer && typeof res.spec.offer === "object" && res.spec.offer.say && res.spec.offer.ask ? res.spec.offer : null;
  if (offer && speakOn && !cutShort && !offeredLast && !opts.brief) { speech = speak(String(offer.say), true); pendingOffer = { ask: String(offer.ask), at: Date.now() + 15000 }; offeredLast = true; }
  else offeredLast = false;
  await speech;
  finishSteps(); setState(SAY_IT[lang] || SAY_IT["en-IN"]);
  // Something said while Vaani was still working: answer it now.
  if (pending) { const q = pending, more = pendingMore; pending = null; pendingMore = {}; setTimeout(() => heardSomething(q, more), 50); return entry; }
  // In a conversation, keep listening once Vaani has finished talking.
  if (conversation) setTimeout(() => { if (conversation && !busy && !listening) listen(true, true); }, 250);
  return entry;
}

// ---------- voice out ----------
// Apple voices come in three qualities. Vaani picks the best installed voice for the language and the
// chosen gender, so downloading a Premium voice makes Vaani sound better with no other change.
const QUALITY = { premium: 3, enhanced: 2, basic: 1 };
let voices = [], gender = store.get("gender", "female");
function bestVoice() {
  const byQ = (a, b) => (QUALITY[b.quality] || 0) - (QUALITY[a.quality] || 0);
  const inLang = voices.filter((v) => v.lang === lang).sort(byQ);
  return inLang.find((v) => v.gender === gender) || inLang[0] || voices.filter((v) => v.lang === "en-IN").sort(byQ)[0] || null;
}
function paintVoice() {
  const v = bestVoice();
  $("voicesel").value = gender;
  const good = v && v.quality !== "basic" && v.gender === gender && v.lang === lang;
  $("voicehint").hidden = true; // natural Microsoft voices are used; the Mac voice is only the offline fallback
  $("voicehint").textContent = "Get better voices";
  $("voicehint").title = v ? `Now using ${v.name} (${v.quality})${v.gender !== gender ? `. No ${gender} voice for this language is installed yet.` : ""}` : "No Indian voice installed";
}
async function loadVoices() { voices = await window.vaani.voices(); paintVoice(); }
loadVoices();
window.addEventListener("focus", loadVoices); // picks up voices downloaded while Vaani was open
$("voicesel").onchange = () => { gender = $("voicesel").value; store.set("gender", gender); paintVoice(); window.vaani.prepareVoice(lang, gender); speak(lang === "hi-IN" ? "नमस्ते, मैं वाणी हूँ। आज के आंकड़े सुनने के लिए तैयार हूँ।" : "Hello, I am Vaani. Ask me anything about today's numbers."); };
$("voicehint").onclick = () => { window.vaani.voiceSettings(); toast("In System Settings, open System voice, then Manage Voices. Under English (India) and Hindi, download the voices marked Premium or Enhanced."); };
function pickVoice() { paintVoice(); }
async function speak(text, append) { const v = bestVoice(); voiceQueued++; try { await window.vaani.speak(text, gender, lang, v?.id, append, bargeIn && conversation && !needsQuiet); } finally { voiceQueued = Math.max(0, voiceQueued - 1); } }
function stopSpeaking() { window.vaani.speakStop(); }

// ---------- home wall: pinned answers ----------
async function showHome() {
  current = null;
  const board = $("board"); board.replaceChildren();
  if (chart) { chart.destroy(); chart = null; }
  // Today (today.js): what needs action, what to watch and what is going well, worked out before anyone asks.
  const today = el("div"); today.id = "todayslot"; board.append(today); todayPaint();
  // Questions from Voice to Tick's agents (needs.js); stays empty when Vaani is not signed in to Voice to Tick.
  const slot = el("div"); slot.id = "needsslot"; board.append(slot); needsPaint(); needsRefresh();
  const pins = await window.vaani.pins(person.id);
  if (!pins.length) { const c = el("div", "card emptywall"); c.append(el("span", "eyebrow", "Pinned"), el("p", "say", "Nothing pinned yet. After any answer, choose Pin this.")); board.append(c); return; }
  const head = el("div", "wallhead"); head.append(el("span", "eyebrow", `Pinned · ${pins.length}`));
  const all = el("button", "ghost", "Refresh all"); all.onclick = () => refreshAll(pins); head.append(all);
  board.append(head);
  const wall = el("div", "wall");
  for (const p of pins) wall.append(pinCard(p));
  board.append(wall);
}
function pinCard(p) {
  const c = el("div", "card pin");
  c.append(el("div", "q", p.question), el("div", "pinhead", p.spec.headline || ""));
  if (Array.isArray(p.spec.tiles) && p.spec.tiles.length) {
    const tiles = el("div", "tiles small");
    for (const t of p.spec.tiles.slice(0, 2)) { const tile = el("div", "tile"); tile.append(el("span", "k", t.label || ""), el("span", "v", t.value || "")); if (t.change) tile.append(el("span", "d " + (["good", "bad", "neutral"].includes(t.tone) ? t.tone : "neutral"), t.change)); tiles.append(tile); }
    c.append(tiles);
  }
  const foot = el("div", "pinfoot");
  foot.append(el("span", "fine2", `Updated ${new Date(p.updatedAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`));
  const open = el("button", "ghost", "Open"); open.onclick = () => render({ ...p, pinned: true });
  const refresh = el("button", "ghost", "Refresh"); refresh.onclick = () => refreshPin(p);
  const remove = el("button", "ghost", "Remove"); remove.onclick = async () => { await window.vaani.pinRemove(person.id, p.id); showHome(); };
  foot.append(open, refresh, remove); c.append(foot);
  return c;
}
async function refreshPin(p, quietAll) {
  const e = await ask(p.asked || p.question, p.question, { quiet: true, fresh: true });
  if (!e) return false;
  await window.vaani.pinSave(person.id, { ...p, spec: e.spec, receipts: e.receipts, updatedAt: Date.now() });
  finishSteps(); setState(SAY_IT[lang] || SAY_IT["en-IN"]);
  if (!quietAll) { toast("Pin refreshed."); showHome(); }
  return true;
}
async function refreshAll(pins) {
  for (const [i, p] of pins.entries()) { toast(`Refreshing ${i + 1} of ${pins.length}…`); await refreshPin(p, true); }
  toast("All pins refreshed."); showHome();
}
async function pinCurrent() {
  if (!current) return;
  const id = current.pinId || `pin-${Date.now()}`;
  await window.vaani.pinSave(person.id, { id, question: current.question, asked: current.asked || current.question, spec: current.spec, receipts: current.receipts, updatedAt: current.at || Date.now() });
  current.pinId = id; toast("Pinned to your home.");
}

// ---------- share ----------
function summaryText(entry) {
  const r = entry.receipts.find((x) => x.data_as_of) || {};
  const tiles = (entry.spec.tiles || []).map((t) => `• ${t.label}: ${t.value}${t.change ? ` (${t.change})` : ""}`).join("\n");
  return `${entry.spec.headline || ""}\n${tiles}\n\nAsked: "${entry.question}"\nSource: Vaani, ${person.label} key · data as of ${r.data_as_of || "today"} · compared with ${r.compared_with || "same dates last year"}`;
}
async function share(openTeams) {
  if (!current) return;
  const box = $("board").getBoundingClientRect();
  const firstCards = [...$("board").querySelectorAll(".card")].slice(0, 2);
  const bottom = firstCards.length ? Math.max(...firstCards.map((c) => c.getBoundingClientRect().bottom)) : box.bottom;
  await window.vaani.share(summaryText(current), { x: box.left, y: box.top, width: box.width, height: Math.min(bottom, window.innerHeight) - box.top }, openTeams);
  toast(openTeams ? "Copied the chart and summary. Teams is opening: paste into the chat and press send." : "Copied the chart and summary. Paste them into Teams or email.");
}

// ---------- drawing ----------
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
function render(entry) {
  current = entry;
  const { question, spec } = entry;
  const board = $("board"); board.replaceChildren();
  const card = el("div", "card");
  const actions = el("div", "actions");
  const pin = el("button", "ghost", entry.pinned ? "Pinned" : "Pin this"); pin.onclick = async () => { await pinCurrent(); pin.textContent = "Pinned"; };
  const copy = el("button", "ghost", "Copy for sharing"); copy.onclick = () => share(false);
  const teams = el("button", "ghost", "Share in Teams"); teams.onclick = () => share(true);
  // A right answer becomes a worked example for teaching the company's own model; a wrong one gets a correction.
  const good = el("button", "ghost", entry.approved ? "Saved as correct" : "✓ Correct answer");
  good.onclick = async () => {
    if (entry.approved) return;
    const r = await window.vaani.saveExample({ person: person.label, lang, question: entry.asked || entry.question, spec: entry.spec, receipts: entry.receipts, tools: entry.tools });
    if (!r.ok) return toast("Could not save this example.");
    entry.approved = true; good.textContent = "Saved as correct";
    toast(`Saved as a training example (${r.count} so far).`);
  };
  const fix = el("button", "ghost", "Correct this"); fix.onclick = () => openCorrection(entry);
  actions.append(el("div", "q", `You asked: “${question}”`), el("span", "sp"), pin, copy, teams, good, fix);
  card.append(actions, el("div", "headline", spec.headline || ""));
  if (spec.say) card.append(el("p", "say", spec.say));
  if (Array.isArray(spec.tiles) && spec.tiles.length) {
    const tiles = el("div", "tiles");
    for (const t of spec.tiles.slice(0, 4)) {
      const tile = el("div", "tile"); tile.append(el("span", "k", t.label || ""), el("span", "v", t.value || ""));
      if (t.change) tile.append(el("span", "d " + (["good", "bad", "neutral"].includes(t.tone) ? t.tone : "neutral"), t.change));
      tiles.append(tile);
    }
    card.append(tiles);
  }
  if (spec.why || spec.next_step) {
    const box = el("div", "insight");
    if (spec.why) { const w = el("p", "why"); w.append(el("b", "", "Why: "), document.createTextNode(spec.why)); box.append(w); }
    if (spec.next_step) { const n = el("p", "next"); n.append(el("b", "", "Do next: "), document.createTextNode(spec.next_step)); box.append(n); }
    card.append(box);
  }
  board.append(card);
  if (chart) { chart.destroy(); chart = null; }
  if (spec.chart && Array.isArray(spec.chart.labels) && spec.chart.labels.length) {
    const c = el("div", "card"); c.append(el("div", "charttitle", spec.chart.title || ""));
    const box = el("div", "chartbox"); const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", spec.chart.title || "Chart");
    box.append(canvas); c.append(box); board.append(c); drawChart(canvas, spec.chart);
  }
  if (spec.table && Array.isArray(spec.table.columns) && Array.isArray(spec.table.rows)) {
    const c = el("div", "card"); const wrap = el("div", "tablewrap"); const tbl = document.createElement("table");
    const hr = document.createElement("tr"); spec.table.columns.forEach((h, i) => hr.append(el("th", i ? "n" : "", h)));
    const thead = document.createElement("thead"); thead.append(hr); tbl.append(thead);
    const tb = document.createElement("tbody");
    for (const row of spec.table.rows.slice(0, 12)) { const tr = document.createElement("tr"); (Array.isArray(row) ? row : []).forEach((v, i) => tr.append(el("td", i ? "n" : "", v))); tb.append(tr); }
    tbl.append(tb); wrap.append(tbl); c.append(wrap); board.append(c);
  }
  board.append(receiptCard(entry));
  if (Array.isArray(spec.followups) && spec.followups.length) {
    const f = el("div", "follow");
    for (const q of spec.followups.slice(0, 3)) { const b = el("button", "", q); b.onclick = () => { showTranscript(String(q), ""); ask(String(q)); }; f.append(b); }
    const c = el("div", "card"); c.append(el("span", "eyebrow", "You could ask next, or just say “only the South” or “now by branch”"), f); board.append(c);
  }
  board.scrollTop = 0;
}
function receiptCard(entry) {
  const d = document.createElement("details"); d.className = "receipt";
  const r = entry.receipts.find((x) => x.data_as_of) || entry.receipts[0];
  d.append(el("summary", "", r ? `Receipt · ${[...new Set(entry.receipts.map((x) => x.tool))].join(", ")}` : "Receipt · no numbers were fetched"));
  if (r) {
    const dl = el("dl", "rc"); const add = (k, v) => { if (v) dl.append(el("dt", "", k), el("dd", "", v)); };
    add("Data as of", r.data_as_of); add("This period", r.this_period); add("Compared with", r.compared_with);
    add("Your key hid", r.your_key_hid); add("Rules", r.rules_version); d.append(dl);
  }
  return d;
}
function drawChart(canvas, spec) {
  const ink = css("--muted"), grid = css("--line"), S = [css("--s1"), css("--s2"), css("--s3")];
  const num = (v) => Number(v) || 0;
  const fmt = (v) => `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}${spec.unit && spec.unit !== "pieces" ? " " + spec.unit : ""}`;
  const series = (spec.series || []).slice(0, 3);
  let type = spec.type, data, options;
  const base = { responsive: true, maintainAspectRatio: false, animation: { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 500 },
    plugins: { legend: { display: series.length > 1 && type !== "waterfall", labels: { color: ink, boxWidth: 12 } },
      tooltip: { callbacks: { label: (c) => `${c.dataset.label ? c.dataset.label + ": " : ""}${fmt(Array.isArray(c.raw) ? c.raw[1] - c.raw[0] : c.raw)}` } } },
    scales: { x: { ticks: { color: ink }, grid: { display: false } }, y: { ticks: { color: ink }, grid: { color: grid } } } };
  if (type === "waterfall") {
    const steps = series[0]?.values?.map(num) || [];
    let run = num(spec.base?.value);
    const runs = [run]; for (const s of steps) runs.push(runs[runs.length - 1] + s);
    const mn = Math.min(...runs), mx = Math.max(...runs);
    let floor = mn > 0 ? Math.max(0, mn - (mx - mn) * 0.6 - mx * 0.02) : mn;
    const stepSize = Math.pow(10, Math.floor(Math.log10(Math.max(mx - mn, 1)))); floor = Math.floor(floor / stepSize) * stepSize; // a round number at the bottom
    const labels = [spec.base?.label || "Last year", ...spec.labels.slice(0, steps.length), spec.end_label || "This period"];
    const bars = [[floor, run]], colors = [S[0]];
    for (const s of steps) { bars.push([run, run + s]); colors.push(s >= 0 ? css("--good") : css("--bad")); run += s; }
    bars.push([floor, run]); colors.push(S[0]);
    data = { labels, datasets: [{ label: "", data: bars, backgroundColor: colors, borderRadius: 4, borderSkipped: false }] };
    options = { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => { const [a, b] = c.raw; const i = c.dataIndex; return i === 0 || i === bars.length - 1 ? fmt(b) : `${b - a >= 0 ? "+" : ""}${fmt(b - a)}`; } } } } };
    options.scales = { ...base.scales, y: { ...base.scales.y, min: floor } };
    type = "bar";
  } else if (type === "doughnut") {
    const vals = series[0]?.values?.map(num) || [];
    data = { labels: spec.labels.slice(0, 6), datasets: [{ data: vals.slice(0, 6), backgroundColor: [S[0], S[1], S[2], css("--muted"), css("--accent"), css("--line")], borderColor: css("--surface"), borderWidth: 2 }] };
    options = { ...base, scales: {}, plugins: { ...base.plugins, legend: { display: true, position: "right", labels: { color: ink, boxWidth: 12 } } } };
  } else if (type === "line") {
    data = { labels: spec.labels.slice(0, 24), datasets: series.map((s, i) => ({ label: s.name || "", data: (s.values || []).slice(0, 24).map((v) => (v == null ? null : num(v))), borderColor: S[i], backgroundColor: S[i], borderWidth: 2, pointRadius: 3, tension: 0.25, spanGaps: true })) };
    options = { ...base };
  } else {
    const horizontal = type === "hbar";
    data = { labels: spec.labels.slice(0, 12), datasets: series.map((s, i) => ({ label: s.name || "", data: (s.values || []).slice(0, 12).map(num), backgroundColor: S[i], borderRadius: 4, borderSkipped: false, maxBarThickness: 36 })) };
    options = { ...base, indexAxis: horizontal ? "y" : "x" };
    if (horizontal) options.scales = { x: { ticks: { color: ink }, grid: { color: grid } }, y: { ticks: { color: ink }, grid: { display: false } } };
    type = "bar";
  }
  chart = new Chart(canvas, { type, data, options });
}

// ---------- small helpers ----------
function setState(t) { $("state").textContent = t; }
function setMic(s) { const m = $("mic"); m.dataset.state = s; m.setAttribute("aria-label", s === "listening" ? "Stop and ask" : s === "working" ? "Stop answering" : "Start talking"); }
function resetSteps() { for (const li of $("steps").children) li.className = ""; }
function step(k, label) {
  let past = true;
  for (const li of $("steps").children) { if (li.dataset.k === k) { li.className = "on"; past = false; } else if (past) li.className = "done"; else li.className = ""; }
  if (label) setState(label);
}
function finishSteps() { for (const li of $("steps").children) if (li.className === "on") li.className = "done"; }
function showError(t) { const c = el("div", "card"); c.append(el("p", "err", t)); $("board").prepend(c); }
function showTranscript(finalText, partial) {
  const t = $("transcript"); t.replaceChildren();
  if (!finalText && !partial) { t.append(el("span", "partial", "Your words appear here.")); return; }
  t.append(document.createTextNode(finalText)); if (partial) t.append(el("span", "partial", " " + partial));
}
function addHistory(entry) {
  const h = $("historybox"); h.hidden = false;
  const b = el("button", "", entry.question); b.onclick = () => render(entry);
  h.insertBefore(b, h.children[1] || null);
}
let toastTimer = null;
function toast(t) { const e = $("toast"); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.hidden = true; }, 4000); }

// Used only by the screen self-test (VAANI_UITEST): sign in and draw a sample answer.
const SAMPLE = { question: "Why did revenue move this quarter?", receipts: [{ tool: "why_did_it_move", data_as_of: "2026-11-24", this_period: "2026-10-01 to 2026-11-24", compared_with: "2025-10-01 to 2025-11-24", your_key_hid: "No sales rows." }],
  spec: { headline: "Revenue rose ₹124 Cr this quarter, led by ARD.", say: "Revenue rose 124 crore.", tiles: [{ label: "This quarter", value: "₹558.44 Cr", change: "+28.5% vs last year", tone: "good" }, { label: "Last year", value: "₹434.41 Cr", change: "same dates", tone: "neutral" }],
    chart: { type: "waterfall", title: "What moved revenue (₹ Cr)", unit: "₹ Cr", labels: ["ARD", "PSK", "OLFS RC"], series: [{ name: "change", values: [53.5, 20.4, 12.7] }], base: { label: "Last year", value: 434.41 }, end_label: "This quarter" },
    table: { columns: ["Channel", "This quarter"], rows: [["ARD", "₹197.63 Cr"]] }, followups: ["By region?"] } };
async function uitestDefault() {
  $("autobrief").checked = false;
  document.querySelector("#people button:nth-of-type(2)").click();
  await new Promise((r) => setTimeout(r, 300));
  render({ ...SAMPLE, at: Date.now() });
  return { chart: typeof Chart, rendered: true };
}

// ---------- "Correct this": a tester says what was wrong; kept with the exact answer for review ----------
function openCorrection(entry) {
  const box = el("div", "card correction");
  const ta = document.createElement("textarea"); ta.id = "correctionbox"; ta.rows = 3; ta.placeholder = "What was wrong, and what should the answer have been?";
  const save = el("button", "ghost", "Save correction"), cancel = el("button", "ghost", "Cancel");
  const row = el("div", "follow"); row.append(save, cancel);
  box.append(el("span", "eyebrow", "Correct this answer"), ta, row, el("p", "fine2", "Saved with the question, the answer, the tools Vaani used and their results. A reviewer checks it before it is used to improve Vaani."));
  $("board").prepend(box); ta.focus();
  cancel.onclick = () => box.remove();
  save.onclick = async () => {
    if (!ta.value.trim()) { ta.focus(); return; }
    const r = await window.vaani.saveFeedback({ person: person.label, question: entry.question, spec: entry.spec, receipts: entry.receipts, tools: entry.tools, correction: ta.value.trim() });
    box.remove(); toast(r.ok ? "Correction saved for review." : "Could not save the correction.");
  };
}
