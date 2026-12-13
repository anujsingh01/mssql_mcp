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
  st.busy = true; stopSpeaking();
  $("heard").textContent = `“${q}”`;
  $("state").textContent = "Thinking…";
  $("mic").classList.add("busy");
  const slow = setTimeout(() => { $("state").textContent = "Checking the numbers…"; }, 6000);
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: st.token, role: st.role, question: q }) });
    const j = await r.json();
    if (j.ended) return finish();
    if (!r.ok || j.error) { $("state").textContent = Rec ? "Tap the microphone and ask" : "Type your question below"; $("askerr").textContent = j.error || "Something went wrong. Try again."; return; }
    st.asked = j.asked || st.asked + 1; st.rolesUsed.add(st.role);
    showAnswer(j);
    $("state").textContent = "Vaani says";
    speak(j.spec.say);
  } catch { $("askerr").textContent = "Couldn't reach Vaani. Check your connection and try again."; $("state").textContent = "Try again"; }
  finally { clearTimeout(slow); st.busy = false; $("mic").classList.remove("busy"); }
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
