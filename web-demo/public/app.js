// Vaani web demo page. Talks to /api on the same server. All text from the server is set with textContent.
const ROLES = [
  { id: "sales-head", label: "Sales head", hint: "Sales, targets, customers",
    tries: ["How are we doing this month?", "Which branch is growing fastest?", "Which customers are buying less than last year?", "Will we hit this month's target?", "What's selling best this year?"] },
  { id: "hr", label: "HR head", hint: "People, hiring, attendance",
    tries: ["Which branch worries you on attrition?", "Where are we short of people?", "Is the air fryer training on track?", "Who's on leave over Christmas?", "Which hiring is stuck?"] },
  { id: "finance", label: "Head of Finance", hint: "Revenue, budget, forecast",
    tries: ["Are we above or below budget this year?", "How is revenue this month against last year?", "Which branch is growing fastest?", "What will we close the month at?", "Why did sales move last month?"] },
  { id: "branch", label: "Branch manager", hint: "Northgate branch only",
    tries: ["How is Northgate doing this year?", "Which Northgate customers stopped buying?", "Who are my top customers this month?", "What's selling best at Northgate?", "How do we rank among branches?"] },
  { id: "supply", label: "Supply head", hint: "Orders, stock, early warnings",
    tries: ["Which orders are at risk today?", "Is the credit hold on DO-81 lifted?", "Will the air fryer launch stock arrive in time?", "Has Malabar accepted their kadais?", "What should I chase first?"] },
  { id: "service", label: "Service head", hint: "Complaints, repairs, spares",
    tries: ["How are complaints this month?", "Which product is causing the most trouble?", "Which complaints are oldest?", "Why is Northgate falling behind?", "Do we have enough gaskets?"] },
];
const $ = (id) => document.getElementById(id);
const st = { role: "sales-head", token: null, ends: 0, asked: 0, busy: false, listening: false, rolesUsed: new Set() };

// ---------- Home ----------
function drawRoles() {
  const box = $("roles"); box.textContent = "";
  for (const r of ROLES) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "role"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(r.id === st.role));
    const t = document.createElement("b"); t.textContent = r.label;
    const h = document.createElement("span"); h.textContent = r.hint;
    b.append(t, h);
    b.onclick = () => { st.role = r.id; drawRoles(); };
    box.append(b);
  }
}
drawRoles();
const fromLink = new URLSearchParams(location.search).get("code");
if (fromLink) $("code").value = fromLink;

fetch("/api/status").then((r) => r.json()).then((s) => {
  if (s.signin && (/VaaniDesktop/.test(navigator.userAgent) || new URLSearchParams(location.search).has("signin"))) return signedInStart();
  if (s.paused) $("starterr").textContent = "The demo is paused right now. Try again later.";
  st.needCode = !!s.codes;
  $("code").hidden = !st.needCode;
  $("sessnote").textContent = st.needCode
    ? `Each code works once and gives you a ${s.minutes}-minute session. Your browser will ask to use the microphone.`
    : `You get a ${s.minutes}-minute session. Your browser will ask to use the microphone.`;
  $("endtitle").textContent = `That's your ${s.minutes} minutes`;
  if (s.book && /^(https:\/\/|mailto:)/.test(s.book)) $("bookbtn").href = s.book;
}).catch(() => {});

$("startform").onsubmit = async (e) => {
  e.preventDefault();
  const code = $("code").value.trim();
  $("starterr").textContent = "";
  if (st.needCode && !code) { $("starterr").textContent = "Enter your demo code first."; $("code").focus(); return; }
  $("startbtn").disabled = true;
  try {
    const r = await fetch("/api/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, role: st.role }) });
    const j = await r.json();
    if (!r.ok) { $("starterr").textContent = j.error || "Couldn't start. Try again."; return; }
    st.token = j.token; st.ends = j.ends;
    history.replaceState(null, "", location.pathname);
    openTalk();
  } catch { $("starterr").textContent = "Couldn't reach Vaani. Check your connection and try again."; }
  finally { $("startbtn").disabled = false; }
};
$("code").oninput = () => { $("starterr").textContent = ""; };

// ---------- Talking ----------
function openTalk() {
  $("home").hidden = true; $("signin").hidden = true; $("talk").hidden = false;
  $("timer").hidden = !!st.person; $("whopill").hidden = !!st.person;
  $("mepill").hidden = $("signout").hidden = !st.person;
  if (st.person) $("mepill").textContent = `${st.person.name} · ${st.person.viewLabel}`;
  $("endbtn").hidden = !!st.person;
  drawSide(); tick(); st.clock = setInterval(tick, 1000);
  if (!canListen()) { $("mic").hidden = true; $("state").textContent = "Type your question below"; $("heard").textContent = "This browser can't listen. Chrome, Edge or Safari can."; }
}
function drawSide() {
  if (st.person) return drawPersonSide();
  const role = ROLES.find((r) => r.id === st.role);
  $("whopill").textContent = `Talking to: ${role.label}`;
  const sw = $("switch"); sw.textContent = "";
  for (const r of ROLES) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = r.label; b.setAttribute("aria-pressed", String(r.id === st.role));
    b.onclick = () => { if (st.busy) return; st.role = r.id; drawSide(); $("answer").hidden = true; $("heard").textContent = ""; $("state").textContent = canListen() ? "Tap the microphone and ask" : "Type your question below"; };
    sw.append(b);
  }
  const tr = $("tries"); tr.textContent = "";
  for (const q of role.tries) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = q;
    b.onclick = () => ask(q);
    tr.append(b);
  }
}
function tick() {
  if (st.person) return;
  const left = Math.max(0, st.ends - Date.now()), m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  $("timer").textContent = `${m}:${String(s).padStart(2, "0")} left`;
  $("timer").classList.toggle("low", left < 60000);
  if (left <= 0) finish();
}
function finish() {
  if (!st.token) return;
  if (Date.now() < st.ends - 5000) $("endtitle").textContent = "Thanks for talking to Vaani";
  clearInterval(st.clock);
  stopSpeaking(); endConvo(null);
  fetch("/api/end", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: st.token }) }).catch(() => {});
  st.token = null;
  $("talk").hidden = true; $("end").hidden = false; $("timer").hidden = true; $("whopill").hidden = true;
  const people = [...st.rolesUsed].map((id) => ROLES.find((r) => r.id === id).label);
  $("endsummary").textContent = st.asked ? `You asked ${st.asked} question${st.asked === 1 ? "" : "s"}${people.length ? `, talking to the ${people.join(", ")}` : ""}.` : "";
}
$("endbtn").onclick = finish;

async function ask(question) {
  const q = String(question || "").trim();
  $("askerr").textContent = "";
  if (!q) { $("askerr").textContent = "Ask a question first."; return; }
  if (st.busy || !st.token) return;
  st.busy = true; st.ignoreAnswer = false; stopSpeaking(); clearTimeout(turnTimer); heardBuf = "";
  $("heard").textContent = `“${q}”`;
  $("state").textContent = "Thinking…";
  $("mic").classList.add("busy");
  const slow = setTimeout(() => { $("state").textContent = "Checking the numbers…"; }, 6000);
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: st.token, role: st.role, question: q }) });
    let j = await r.json();
    if (j.ended && st.person && !j.signin && !st.retried) { st.retried = true; st.busy = false; if (await startPersonSession()) return await ask(q); return; }
    st.retried = false;
    if (j.ended) return st.person ? signOutHere("Your sign-in has ended. Sign in again.") : finish();
    if (st.ignoreAnswer) { st.ignoreAnswer = false; return; }  // they said "stop" while it was working
    if (!r.ok || j.error) { $("state").textContent = canListen() ? "Tap the microphone and ask" : "Type your question below"; $("askerr").textContent = j.error || "Something went wrong. Try again."; return; }
    st.asked = j.asked || st.asked + 1; st.rolesUsed.add(st.role);
    showAnswer(j);
    $("state").textContent = st.convo ? "Vaani says (talk over her to cut in)" : "Vaani says";
    speak(j.spec.say, j.sayId);
  } catch { $("askerr").textContent = "Couldn't reach Vaani. Check your connection and try again."; $("state").textContent = "Try again"; }
  finally { clearTimeout(slow); st.busy = false; $("mic").classList.remove("busy"); if (!st.speaking) listeningState(); }
}
function showAnswer(j) {
  const s = j.spec;
  $("answer").hidden = false;
  $("headline").textContent = s.headline || "";
  const tl = $("tiles"); tl.textContent = "";
  for (const t of s.tiles || []) {
    if (!t.label || !t.value) continue;
    const d = document.createElement("div"); d.className = "tile";
    const l = document.createElement("div"); l.className = "l"; l.textContent = t.label;
    const v = document.createElement("div"); v.className = "v"; v.textContent = t.value;
    d.append(l, v); tl.append(d);
  }
  $("say").textContent = s.say || "";
  $("why").textContent = s.why || "No working was needed for this one.";
  $("next").textContent = ""; if (s.next_step) { const b = document.createElement("b"); b.textContent = "Next step: "; $("next").append(b, document.createTextNode(s.next_step)); }
  const records = ["hr", "supply", "service"].includes(st.role);
  const looked = (j.tools || []).filter((t) => t !== "ToolSearch").length;
  $("meta").textContent = `${records ? "From the company's records as of 30 Nov 2026, 9:00 am" : "From the company's sales data, up to 30 Nov 2026"} · ${looked} lookup${looked === 1 ? "" : "s"} · answered in ${Math.round((j.ms || 0) / 1000)} s · made-up demo data`;
  $("working").open = false;
}
$("typeform").onsubmit = (e) => { e.preventDefault(); const v = $("typed").value; if (!v.trim()) { $("askerr").textContent = "Type a question first."; return; } $("typed").value = ""; ask(v); };
$("typed").oninput = () => { $("askerr").textContent = ""; };

// ---------- Voice: a hands-free conversation, like the desktop app ----------
// Tap the microphone once and just talk. The microphone stays on while Vaani speaks: say "stop" (or "ruko", "bas")
// and she stops at once; start a new question and she stops and listens. Her own voice coming back through the
// speakers is recognised and ignored. "Bye" or "thank you" ends the conversation. Tap again to end it too.
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const STOP = /^(?:ok(?:ay)?\s+)?(?:stop|stop it|stop now|please stop|wait|hold on|enough|cancel|quiet|shut up|ruko|ruk jao|ruk|bas|bas karo|chup|chup raho|रुको|रुक जाओ|बस|बस करो|चुप)[.!\s]*$/i;
const BYE = /^(?:bye|goodbye|good bye|thank you|thanks|thank you so much|that's all|that is all|dhanyavad|shukriya|धन्यवाद|शुक्रिया)[.!\s]*$/i;
const words = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
// The desktop app (and a browser that can't listen itself) sends each thing said to the server, which turns it
// into words; the browser's own listening is used everywhere else.
const DESKTOP = /VaaniDesktop/.test(navigator.userAgent);
let useServerEars = false, serverCanHear = false;
const canListen = () => useServerEars || (!!Rec && !DESKTOP);
let rec = null, heardBuf = "", turnTimer = null, idleTimer = null;
st.convo = false; st.speaking = false; st.saying = ""; st.ignoreAnswer = false;

function setMicLook() {
  const m = $("mic");
  m.classList.toggle("on", st.convo);
  m.setAttribute("aria-label", st.speaking ? "Stop Vaani talking" : st.convo ? "End the conversation" : "Start a conversation");
}
function listeningState() { if (st.convo && !st.busy && !st.speaking) $("state").textContent = "Listening… just talk"; }

// Is what the microphone heard Vaani's own voice coming back? Most of its words are in what she is saying.
function isEcho(t) {
  const w = words(t), said = new Set(words(st.saying));
  if (!w.length) return true;
  return w.filter((x) => said.has(x)).length / w.length >= 0.6;
}
function onHeard(text, final) {
  const t = text.trim(); if (!t) return;
  if (STOP.test(t)) { if (final || t.split(/\s+/).length <= 3) return stopNow(); }
  if (st.speaking) {
    if (isEcho(t)) return;                 // her own voice: ignore
    if (words(t).length >= 2) hush();      // the person is cutting in: stop talking and listen
    else return;
  }
  if (st.busy) return;                     // still working out the last answer: "stop" is the only thing heard
  $("heard").textContent = t;
  if (final) {
    heardBuf = (heardBuf + " " + t).trim();
    clearTimeout(turnTimer);
    turnTimer = setTimeout(endTurn, 900);  // a short pause after speech ends the question
  }
}
function endTurn() {
  const q = heardBuf.trim(); heardBuf = "";
  if (!q || STOP.test(q)) return listeningState();
  if (BYE.test(q)) { $("heard").textContent = q; return endConvo("Bye! Tap the microphone to talk again."); }
  ask(q);
}
function stopNow() {
  clearTimeout(turnTimer); heardBuf = "";
  if (st.busy) st.ignoreAnswer = true;
  hush();
  $("heard").textContent = "";
  $("state").textContent = st.convo ? "Stopped. Go ahead, I'm listening." : "Stopped";
}
function startRec() {
  if (useServerEars) return earsStart();
  if (!rec || !st.convo) return;
  try { rec.start(); } catch {}
}
if (Rec) {
  rec = new Rec(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = true;
  rec.onresult = (e) => {
    clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!st.busy && !st.speaking) endConvo("I'll stop listening now. Tap the microphone to talk again."); }, 45000);
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]; onHeard(r[0].transcript, r.isFinal);
      if (!r.isFinal && !st.speaking && !st.busy) { clearTimeout(turnTimer); $("heard").textContent = (heardBuf + " " + r[0].transcript).trim(); }
    }
  };
  rec.onerror = (e) => {
    if (e.error === "network" && serverCanHear && !useServerEars) { useServerEars = true; try { rec.abort(); } catch {} return startRec(); }
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { endConvo(""); $("askerr").textContent = "The microphone is blocked. Allow it in your browser, or type below."; }
  };
  rec.onend = () => { if (st.convo && !useServerEars) setTimeout(startRec, 150); };  // keep listening for the whole conversation
}
function startConvo() {
  st.convo = true; $("askerr").textContent = ""; unlockAudio();
  startRec(); setMicLook(); listeningState();
  clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!st.busy && !st.speaking) endConvo("I'll stop listening now. Tap the microphone to talk again."); }, 45000);
}
function endConvo(msg) {
  st.convo = false; clearTimeout(turnTimer); clearTimeout(idleTimer); heardBuf = "";
  try { rec?.abort(); } catch {}
  earsStop();
  setMicLook();
  if (msg != null && !st.busy) $("state").textContent = msg || "Tap the microphone and ask";
}
$("mic").onclick = () => {
  if (!canListen()) return;
  if (st.speaking || st.busy) return stopNow();
  if (st.convo) endConvo("Tap the microphone and ask"); else startConvo();
};

// Speaking: Vaani's own voice streamed from the server; the browser's voice only if that isn't available.
const player = new Audio(); player.preload = "auto";
let serverVoice = false;
fetch("/api/status").then((r) => r.json()).then((s) => {
  serverVoice = !!s.voice; serverCanHear = !!s.hear;
  useServerEars = serverCanHear && (DESKTOP || !Rec);
}).catch(() => {});
// A browser lets a page play sound only after a tap: play a moment of silence on the microphone tap.
function unlockAudio() {
  try {
    const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf), w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    player.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    player.play().catch(() => {});
  } catch {}
}
function speak(text, sayId) {
  if (!text) return;
  st.saying = text; st.speaking = true; player.volume = 1; setMicLook();
  const done = () => { if (!st.speaking) return; st.speaking = false; st.saying = ""; setMicLook(); listeningState(); };
  if (serverVoice && sayId != null && st.token) {
    player.onended = done;
    player.onerror = () => { if (st.speaking) browserSpeak(text, done); };
    player.src = `/api/speak?token=${encodeURIComponent(st.token)}&n=${sayId}`;
    player.play().catch(() => { if (st.speaking) browserSpeak(text, done); });
  } else browserSpeak(text, done);
}
let bvoice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  const like = (re) => vs.find((v) => re.test(v.name) || re.test(v.lang));
  bvoice = vs.find((v) => v.lang === "en-IN" && /male|rishi|prabhat/i.test(v.name)) || vs.find((v) => v.lang === "en-IN") ||
    like(/Google UK English Male/) || like(/Daniel|Alex/) || vs.find((v) => /^en/.test(v.lang)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function browserSpeak(text, done) {
  if (!("speechSynthesis" in window)) return done();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (bvoice) { u.voice = bvoice; u.lang = bvoice.lang; }
  u.rate = 1.02; u.onend = done; u.onerror = done;
  speechSynthesis.speak(u);
}
function hush() {
  try { player.pause(); player.removeAttribute("src"); player.load(); } catch {}
  try { speechSynthesis.cancel(); } catch {}
  if (st.speaking) { st.speaking = false; st.saying = ""; setMicLook(); }
}
function stopSpeaking() { hush(); }

// ---------- Hearing through the server ----------
// The microphone stays open for the whole conversation (with the computer's echo cancelling, so Vaani's own voice
// is mostly removed). When someone starts talking, the recording begins (with a moment from just before); a short
// pause ends it and it goes to the server to be turned into words. While Vaani is talking, a louder, longer sound
// is needed, and her voice is turned down at once so the person knows they were heard; then "stop" stops her, a
// new question cuts in, and her own voice coming back is ignored and she carries on at full volume.
const ears = { stream: null, ctx: null, src: null, node: null, pre: [], cur: null, voiced: 0, quiet: 0, noise: 0.004, chain: Promise.resolve() };
const RATE = 16000, FRAME = 512, FRAME_S = FRAME / RATE;
async function earsStart() {
  if (ears.stream || !st.convo) return;
  try {
    ears.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch {
    endConvo(""); $("askerr").textContent = "The microphone is blocked. Allow it, or type below."; return;
  }
  if (!st.convo) return earsStop();
  ears.ctx = new AudioContext({ sampleRate: RATE });
  ears.src = ears.ctx.createMediaStreamSource(ears.stream);
  ears.node = ears.ctx.createScriptProcessor(FRAME, 1, 1);
  ears.node.onaudioprocess = (e) => earsFrame(new Float32Array(e.inputBuffer.getChannelData(0)));
  const mute = ears.ctx.createGain(); mute.gain.value = 0;   // keeps the processor running without playing the mic back
  ears.src.connect(ears.node); ears.node.connect(mute); mute.connect(ears.ctx.destination);
  ears.pre = []; ears.cur = null; ears.voiced = 0;
}
function earsStop() {
  try { ears.node?.disconnect(); ears.src?.disconnect(); } catch {}
  try { ears.stream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { ears.ctx?.close(); } catch {}
  Object.assign(ears, { stream: null, ctx: null, src: null, node: null, pre: [], cur: null, voiced: 0, quiet: 0 });
}
function earsFrame(f) {
  let sum = 0; for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
  const rms = Math.sqrt(sum / f.length);
  const thr = st.speaking ? Math.max(ears.noise * 6, 0.035) : Math.max(ears.noise * 3, 0.012);
  if (!ears.cur) {
    ears.pre.push(f); if (ears.pre.length > 16) ears.pre.shift();          // about half a second kept from before
    if (rms > thr) ears.voiced++; else { ears.voiced = 0; ears.noise = Math.min(0.05, ears.noise * 0.97 + rms * 0.03); }
    if (ears.voiced >= (st.speaking ? 9 : 4)) {                             // about 0.3 s of voice (0.13 s when quiet)
      ears.cur = ears.pre.slice(); ears.pre = []; ears.quiet = 0; ears.voiced = 0;
      if (st.speaking) player.volume = 0.25;
      clearTimeout(idleTimer);
      if (!st.speaking && !st.busy) $("state").textContent = "Hearing you…";
    }
    return;
  }
  ears.cur.push(f);
  ears.quiet = rms > thr * 0.7 ? 0 : ears.quiet + 1;
  if (ears.quiet * FRAME_S >= 0.85 || ears.cur.length * FRAME_S >= 20) {
    const frames = ears.cur; ears.cur = null;
    const wav = toWav(frames.slice(0, frames.length - Math.max(0, ears.quiet - 8)));
    ears.chain = ears.chain.then(() => earsSend(wav));
  }
}
function toWav(frames) {
  const n = frames.reduce((a, f) => a + f.length, 0), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  let o = 44; for (const f of frames) for (let i = 0; i < f.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, f[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}
async function earsSend(wav) {
  let text = "";
  try {
    const r = await fetch(`/api/hear?token=${encodeURIComponent(st.token || "")}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav });
    const j = await r.json();
    if (j.ended) { if (st.person) await startPersonSession(); else return finish(); }
    text = r.ok ? String(j.text || "").trim() : "";
    if (!r.ok && j.error && !st.speaking && !st.busy) $("askerr").textContent = j.error;
  } catch {}
  if (st.speaking) player.volume = 1;
  clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (st.convo && !st.busy && !st.speaking) endConvo("I'll stop listening now. Tap the microphone to talk again."); }, 45000);
  if (!st.convo) return;
  if (!text || /^\(.*\)$/.test(text)) { if (!st.speaking && !st.busy) listeningState(); return; }
  heardWhole(text);
}
// One complete thing the person said.
function heardWhole(t) {
  if (STOP.test(t)) return stopNow();
  if (st.speaking) {
    if (isEcho(t) || words(t).length < 2) return;   // her own voice, or a stray sound: she carries on
    hush();                                         // the person cut in with something new
  }
  if (st.busy) return;
  if (BYE.test(t)) { $("heard").textContent = t; return endConvo("Bye! Tap the microphone to talk again."); }
  $("askerr").textContent = "";
  ask(t);
}

// ---------- Signed in (the desktop app): people sign in with their Voice to Tick account ----------
// The app keeps only a sign-in ticket (no keys, no Voice to Tick password); the server does the rest.
const TICKET = "vaani.ticket";
const ticket = () => { try { return localStorage.getItem(TICKET) || ""; } catch { return ""; } };
const auth = () => ({ "content-type": "application/json", authorization: `Bearer ${ticket()}` });
function showSignin(msg) {
  $("home").hidden = true; $("talk").hidden = true; $("end").hidden = true; $("signin").hidden = false;
  $("mepill").hidden = $("signout").hidden = true; $("timer").hidden = $("whopill").hidden = true;
  $("sierr").textContent = msg || "";
  setTimeout(() => $(($("siemail").value ? "sipass" : "siemail")).focus(), 50);
}
async function signedInStart() {
  if (!ticket()) return showSignin();
  if (!(await startPersonSession())) return;
  openTalk();
}
async function startPersonSession() {
  try {
    const r = await fetch("/api/start", { method: "POST", headers: auth(), body: "{}" });
    const j = await r.json();
    if (r.status === 401) { signOutHere("Your sign-in has ended. Sign in again."); return false; }
    if (!r.ok) { showSignin(j.error || "Couldn't start Vaani. Try again."); return false; }
    st.token = j.token; st.ends = j.ends; st.person = j.me;
    return true;
  } catch { showSignin("Couldn't reach Vaani. Check the internet connection and try again."); return false; }
}
$("signinform").onsubmit = async (e) => {
  e.preventDefault(); $("sierr").textContent = "";
  const email = $("siemail").value.trim(), password = $("sipass").value, code = $("sicode").value.trim();
  if (!email || !password) { $("sierr").textContent = "Enter your work email and password."; return; }
  $("sibtn").disabled = true;
  try {
    const r = await fetch("/api/signin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, code }) });
    const j = await r.json();
    if (j.needCode) { $("sicodewrap").hidden = false; $("sierr").textContent = j.error; $("sicode").value = ""; $("sicode").focus(); return; }
    if (!r.ok) { $("sierr").textContent = j.error || "Couldn't sign in. Try again."; return; }
    try { localStorage.setItem(TICKET, j.ticket); } catch {}
    $("sipass").value = ""; $("sicode").value = ""; $("sicodewrap").hidden = true;
    if (await startPersonSession()) openTalk();
  } catch { $("sierr").textContent = "Couldn't reach Vaani. Check the internet connection and try again."; }
  finally { $("sibtn").disabled = false; }
};
for (const id of ["siemail", "sipass", "sicode"]) $(id).oninput = () => { $("sierr").textContent = ""; };
function signOutHere(msg) {
  try { endConvo(null); hush(); } catch {}
  st.person = null; st.token = null;
  try { localStorage.removeItem(TICKET); } catch {}
  $("answer").hidden = true; $("heard").textContent = "";
  showSignin(msg);
}
$("signout").onclick = async () => {
  const t = ticket();
  if (t) fetch("/api/signout", { method: "POST", headers: auth(), body: "{}" }).catch(() => {});
  signOutHere("");
};
function drawPersonSide() {
  $("switch").textContent = ""; $("switch").previousElementSibling.hidden = true;
  const figures = st.person.view
    ? ["How are we doing this month?", "Which branch is growing fastest?", "Which customers are buying less than last year?", "Will we hit this month's target?"] : [];
  const tasks = ["What tasks are late?", "What's pending with my team?", "Give Ravi a task to check the Northgate stock by Friday"];
  const tr = $("tries"); tr.textContent = "";
  for (const q of [...figures, ...tasks]) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = q;
    b.onclick = () => ask(q);
    tr.append(b);
  }
}
