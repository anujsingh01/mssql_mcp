// Vaani web demo page. Talks to /api on the same server. All text from the server is set with textContent.
const ROLES = [
  { id: "sales-head", label: "Sales head", hint: "Sales, targets, customers",
    tries: ["How are we doing this month?", "Which branch is growing fastest?", "Which customers are buying less than last year?", "What's selling best this year?"] },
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
$("startbtn").onclick = () => { st.ends = Date.now() + 10 * 60000; st.token = "local"; openTalk(); };

// ---------- Talking ----------
function openTalk() {
  $("home").hidden = true; $("talk").hidden = false;
  $("timer").hidden = false; $("whopill").hidden = false;
  drawSide(); tick(); st.clock = setInterval(tick, 1000);
  if (!Rec) { $("mic").hidden = true; $("state").textContent = "Type your question below"; $("heard").textContent = "This browser can't listen. Chrome, Edge or Safari can."; }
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
  stopSpeaking(); try { rec?.abort(); } catch {}
  st.token = null;
  $("talk").hidden = true; $("end").hidden = false; $("timer").hidden = true; $("whopill").hidden = true;
  const people = [...st.rolesUsed].map((id) => ROLES.find((r) => r.id === id).label);
  $("endsummary").textContent = st.asked ? `You asked ${st.asked} question${st.asked === 1 ? "" : "s"}${people.length ? `, talking to the ${people.join(", ")}` : ""}.` : "";
}
$("endbtn").onclick = finish;

const STOP = new Set("a an the is are was were be do does did we our us i me my you your of to in on for at by with and or it its this that these those what which who whom how why when will would can could should there here have has had any some much many from about than then so up down get show tell give please".split(" "));
const words = (t) => String(t).toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, ""));
function match(q, roleId) {
  const qw = new Set(words(q)); let best = null;
  for (const [rid, list] of Object.entries(window.ANSWERS || {})) for (const item of list) {
    const iw = new Set(words(item.q)); let hit = 0; for (const w of qw) if (iw.has(w)) hit++;
    const score = hit / Math.max(1, Math.min(qw.size, iw.size)) + (rid === roleId ? 0.15 : 0);
    if (!best || score > best.score) best = { score, rid, item };
  }
  return best && best.score >= 0.5 ? best : null;
}
async function ask(question) {
  const q = String(question || "").trim();
  $("askerr").textContent = "";
  if (!q) { $("askerr").textContent = "Ask a question first."; return; }
  if (st.busy || !st.token) return;
  st.busy = true; stopSpeaking();
  $("heard").textContent = `“${q}”`;
  $("state").textContent = "Thinking…";
  $("mic").classList.add("busy");
  const m = match(q, st.role);
  await new Promise((ok) => setTimeout(ok, 1200 + Math.random() * 800));
  st.busy = false; $("mic").classList.remove("busy");
  if (!m) {
    const role = ROLES.find((r) => r.id === st.role);
    $("answer").hidden = true; $("state").textContent = "Try one of the questions on the right";
    speak(`In this demo I'm set up for a few questions for the ${role.label}. Try one of the ones listed, in your own words.`);
    return;
  }
  if (m.rid !== st.role) { st.role = m.rid; drawSide(); $("heard").textContent = `“${q}”`; }
  st.asked++; st.rolesUsed.add(st.role);
  showAnswer({ spec: m.item.spec, tools: m.item.tools || ["x"], ms: m.item.ms });
  $("state").textContent = "Vaani says";
  speak(m.item.spec.say);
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
    $("meta").textContent = `${records ? "From the company's records as of 30 Nov 2026, 9:00 am" : "From the company's sales data, up to 30 Nov 2026"} · made-up demo data`;
  $("working").open = false;
}
$("typeform").onsubmit = (e) => { e.preventDefault(); const v = $("typed").value; if (!v.trim()) { $("askerr").textContent = "Type a question first."; return; } $("typed").value = ""; ask(v); };
$("typed").oninput = () => { $("askerr").textContent = ""; };

// ---------- Voice ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
if (Rec) {
  rec = new Rec(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = false;
  let finalText = "";
  rec.onstart = () => { st.listening = true; finalText = ""; $("mic").classList.add("on"); $("state").textContent = "Listening…"; $("heard").textContent = ""; };
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finalText += t; else interim += t; }
    $("heard").textContent = (finalText + interim).trim();
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { $("askerr").textContent = "The microphone is blocked. Allow it in your browser, or type below."; }
    else if (e.error === "no-speech") { $("askerr").textContent = "I didn't hear anything. Tap and try again."; }
  };
  rec.onend = () => {
    st.listening = false; $("mic").classList.remove("on");
    if (finalText.trim()) ask(finalText.trim());
    else if (!st.busy) $("state").textContent = "Tap the microphone and ask";
  };
}
$("mic").onclick = () => {
  if (!rec || st.busy) return;
  stopSpeaking();
  if (st.listening) { rec.stop(); return; }
  $("askerr").textContent = "";
  try { rec.start(); } catch {}
};

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  const like = (re) => vs.find((v) => re.test(v.name) || re.test(v.lang));
  voice = vs.find((v) => v.lang === "en-IN" && /female|veena|isha|neerja/i.test(v.name)) || vs.find((v) => v.lang === "en-IN") ||
    like(/Google UK English Female/) || like(/Samantha|Serena|Kate/) || vs.find((v) => /^en/.test(v.lang)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text) {
  if (!("speechSynthesis" in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = 1.02;
  speechSynthesis.speak(u);
}
function stopSpeaking() { try { speechSynthesis.cancel(); } catch {} }
