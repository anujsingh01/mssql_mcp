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
  $("home").hidden = true; $("talk").hidden = false;
  $("timer").hidden = false; $("whopill").hidden = false;
  drawSide(); tick(); st.clock = setInterval(tick, 1000);
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) { $("mic").hidden = true; $("state").textContent = "Type your question below"; $("heard").textContent = "This browser can't listen. Chrome, Edge or Safari can."; }
}
function drawSide() {
  const role = ROLES.find((r) => r.id === st.role);
  $("whopill").textContent = `Talking to: ${role.label}`;
  const sw = $("switch"); sw.textContent = "";
  for (const r of ROLES) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = r.label; b.setAttribute("aria-pressed", String(r.id === st.role));
    b.onclick = () => { if (st.busy) return; st.role = r.id; drawSide(); $("answer").hidden = true; $("heard").textContent = ""; $("state").textContent = Rec ? "Tap the microphone and ask" : "Type your question below"; };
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
    const j = await r.json();
    if (j.ended) return finish();
    if (st.ignoreAnswer) { st.ignoreAnswer = false; return; }  // they said "stop" while it was working
    if (!r.ok || j.error) { $("state").textContent = Rec ? "Tap the microphone and ask" : "Type your question below"; $("askerr").textContent = j.error || "Something went wrong. Try again."; return; }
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
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { endConvo(""); $("askerr").textContent = "The microphone is blocked. Allow it in your browser, or type below."; }
  };
  rec.onend = () => { if (st.convo) setTimeout(startRec, 150); };  // keep listening for the whole conversation
}
function startConvo() {
  st.convo = true; $("askerr").textContent = ""; unlockAudio();
  startRec(); setMicLook(); listeningState();
  clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!st.busy && !st.speaking) endConvo("I'll stop listening now. Tap the microphone to talk again."); }, 45000);
}
function endConvo(msg) {
  st.convo = false; clearTimeout(turnTimer); clearTimeout(idleTimer); heardBuf = "";
  try { rec?.abort(); } catch {}
  setMicLook();
  if (msg != null && !st.busy) $("state").textContent = msg || "Tap the microphone and ask";
}
$("mic").onclick = () => {
  if (!rec) return;
  if (st.speaking || st.busy) return stopNow();
  if (st.convo) endConvo("Tap the microphone and ask"); else startConvo();
};

// Speaking: Vaani's own voice streamed from the server; the browser's voice only if that isn't available.
const player = new Audio(); player.preload = "auto";
let serverVoice = false;
fetch("/api/status").then((r) => r.json()).then((s) => { serverVoice = !!s.voice; }).catch(() => {});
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
  st.saying = text; st.speaking = true; setMicLook();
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
