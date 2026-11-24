// Vaani screen logic: voice in, ask the brain, draw the answer, speak it. Plus a pinned home wall,
// sharing, languages, meeting mode and a morning brief that plays by itself once a day.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const SUGGEST = {
  owner: ["How are we doing this year?", "Run the watchdog.", "Which regions grew fastest this quarter?", "Which big customers went quiet?"],
  finance: ["How is revenue doing this year compared with last year?", "Why did revenue move this quarter? Break it down by channel.", "Which branches are growing fastest in revenue this year?", "Show me our top ten customers by revenue this month."],
  "sales-head": ["How many pieces have we sold this year against last year?", "Which channels are falling behind this quarter?", "Rank the branches on growth in pieces this year.", "Which regular customers stopped buying?"],
  "region-south": ["How is the South doing this year?", "Rank my branches on growth this quarter.", "Why did South revenue move this month, by branch?", "Show me North region sales."],
  "branch-chennai": ["How is my branch doing this year?", "Where does my branch rank?", "Which of my customers stopped buying?", "Show me Hyderabad's sales."],
  "channel-ecommerce": ["How is e-commerce doing this year?", "Which e-commerce customers are growing fastest?", "Which products sell most online this month?", "Show me ARD channel sales."],
  "segment-appliances": ["How are appliances doing this year?", "Which appliance categories drove growth this quarter?", "Top ten appliance products this month.", "Which branches sell the most appliances?"],
};
const BRIEF = {
  owner: "Give me my morning brief: revenue and pieces this month against last year, the biggest mover by channel, and anything the watchdog flags.",
  finance: "Give me my morning brief: domestic revenue this month and this year against last year, and the channel that moved revenue most this month.",
  "sales-head": "Give me my morning brief: pieces sold this month against last year, the best and worst channel this month, and how many regular customers went quiet.",
  "region-south": "Give me my morning brief: South revenue and pieces this month against last year, and my best and worst branch on growth.",
  "branch-chennai": "Give me my morning brief: my branch's pieces and revenue this month against last year, my rank, and my top customer who went quiet.",
  "channel-ecommerce": "Give me my morning brief: e-commerce revenue this month against last year and my fastest-growing customer.",
  "segment-appliances": "Give me my morning brief: appliance revenue this month against last year and the appliance category that moved most.",
};
const LABELS = { sales_summary: "sales summary", why_did_it_move: "what moved", branch_rank: "branch ranking", top_list: "top list", lost_customers: "customers who went quiet", watchdog: "watchdog checks" };
const SAY_IT = { "en-IN": "Hold Space and speak", "hi-IN": "Space दबाकर बोलिए" };

let person = null, busy = false, listening = false, buffer = "", chart = null;
let speakOn = store.get("speakOn", true), lang = store.get("lang", "en-IN"), meeting = false, current = null;
const turns = [], notes = [];

// ---------- sign-in ----------
window.vaani.people().then(({ people, coming }) => {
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
  $("signin").hidden = true; $("main").hidden = false;
  $("personchip").textContent = `${p.label} · ${p.scope}`;
  const t = $("try"); t.replaceChildren(el("span", "eyebrow", "Try saying"));
  for (const q of SUGGEST[p.id] || []) { const b = el("button", "", q); b.onclick = () => { showTranscript(q, ""); ask(q); }; t.append(b); }
  $("historybox").replaceChildren(el("span", "eyebrow", "Earlier today")); $("historybox").hidden = true;
  await showHome();
  // Vaani speaks first: the morning brief plays by itself the first time each person signs in each day.
  const today = new Date().toISOString().slice(0, 10), seen = store.get("briefSeen", {});
  if ($("autobrief").checked && seen[p.id] !== today) { seen[p.id] = today; store.set("briefSeen", seen); setTimeout(playBrief, 600); }
}
function playBrief() { showTranscript("Morning brief", ""); ask(BRIEF[person.id], "Your morning brief"); }
$("briefbtn").onclick = playBrief;
$("switchbtn").onclick = () => { stopSpeaking(); if (busy) window.vaani.cancel(); $("main").hidden = true; $("signin").hidden = false; };
$("homebtn").onclick = () => showHome();
$("speakbtn").onclick = () => { speakOn = !speakOn; store.set("speakOn", speakOn); paintSpeak(); if (!speakOn) stopSpeaking(); };
function paintSpeak() { $("speakbtn").setAttribute("aria-pressed", String(speakOn)); $("speakbtn").textContent = `Spoken answers: ${speakOn ? "on" : "off"}`; }
paintSpeak();
$("autobrief").checked = store.get("autoBrief", true);
$("autobrief").onchange = () => store.set("autoBrief", $("autobrief").checked);

// ---------- languages ----------
window.vaani.languages().then((list) => {
  const sel = $("langsel"); sel.replaceChildren();
  for (const l of list) { const o = el("option", "", l.name); o.value = l.id; sel.append(o); }
  if (!list.some((l) => l.id === lang)) lang = list[0]?.id || "en-IN";
  sel.value = lang; setState(SAY_IT[lang] || SAY_IT["en-IN"]);
});
$("langsel").onchange = () => { lang = $("langsel").value; store.set("lang", lang); pickVoice(); setState(SAY_IT[lang] || SAY_IT["en-IN"]); };

// ---------- meeting mode ----------
$("meetbtn").onclick = () => {
  meeting = !meeting;
  document.body.classList.toggle("meeting", meeting);
  $("meetbtn").setAttribute("aria-pressed", String(meeting));
  $("meetbtn").textContent = meeting ? "Meeting mode: on" : "Meeting mode";
  $("notes").hidden = !meeting;
  if (chart) chart.resize();
};
function addNote(entry) {
  notes.push({ at: new Date(), who: person.label, q: entry.question, a: entry.spec.headline || "" });
  const li = el("li"); li.append(el("span", "nt", new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("b", "", entry.question), el("span", "", entry.spec.headline || ""));
  $("noteslist").append(li);
}
$("copynotes").onclick = async () => {
  const text = notes.map((n) => `${n.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}  Q: ${n.q}\n       A: ${n.a}`).join("\n\n");
  try { await navigator.clipboard.writeText(`Meeting notes (Vaani, ${new Date().toLocaleDateString()})\n\n${text}`); toast("Notes copied. Paste them into Teams, email or Word."); }
  catch { toast("Could not copy the notes."); }
};

// ---------- voice in ----------
window.vaani.onListen((m) => {
  if (m.type === "ready") { listening = true; setMic("listening"); setState(lang === "hi-IN" ? "सुन रही हूँ…" : "Listening…"); }
  else if (m.type === "partial") showTranscript(m.text, "");
  else if (m.type === "final") { buffer = m.text || ""; showTranscript(buffer, ""); }
  else if (m.type === "error") { setState("Voice problem"); showError(m.message); }
  else if (m.type === "ended") {
    listening = false; setMic(busy ? "working" : "idle");
    if (buffer.trim()) ask(buffer); else if (!busy) setState(SAY_IT[lang] || SAY_IT["en-IN"]);
  }
});
function startListening() { if (listening || busy) return; stopSpeaking(); buffer = ""; showTranscript("", ""); setState("Opening the microphone…"); setMic("listening"); window.vaani.listenStart(lang); }
function stopListening() { if (listening) { setState("Catching your last words…"); window.vaani.listenStop(); } }
$("mic").onclick = () => { if (busy) { window.vaani.cancel(); return; } listening ? stopListening() : startListening(); };
let spaceDown = false;
window.addEventListener("keydown", (e) => { if (e.code === "Space" && !e.repeat && !$("main").hidden && !["INPUT", "SELECT"].includes(document.activeElement?.tagName)) { e.preventDefault(); spaceDown = true; startListening(); } });
window.addEventListener("keyup", (e) => { if (e.code === "Space" && spaceDown) { e.preventDefault(); spaceDown = false; stopListening(); } });

// ---------- asking ----------
window.vaani.onProgress((p) => {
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
  busy = true; setMic("working"); $("steps").hidden = false; resetSteps(); step("hear"); step("think", "Understanding…");
  const res = await window.vaani.ask(person.id, question, opts.fresh ? [] : turns, lang);
  busy = false; setMic("idle");
  if (res.cancelled) { setState("Stopped"); return null; }
  if (res.error) { setState("Could not answer"); showError(res.error); return null; }
  const entry = { question: shownAs || question, asked: question, spec: res.spec, receipts: res.receipts || [], at: Date.now() };
  if (opts.quiet) return entry;
  turns.push({ role: "user", content: question }, { role: "assistant", content: memoryOf(res.spec) });
  while (turns.length > 8) turns.shift();
  render(entry); addHistory(entry); if (meeting) addNote(entry);
  if (speakOn && res.spec.say) { step("speak", "Speaking…"); await speak(String(res.spec.say)); }
  finishSteps(); setState(SAY_IT[lang] || SAY_IT["en-IN"]);
  return entry;
}

// ---------- voice out ----------
let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === lang) || vs.find((v) => v.lang.startsWith(lang.slice(0, 2))) || vs.find((v) => v.lang === "en-IN") || vs.find((v) => v.lang.startsWith("en")) || null;
}
speechSynthesis.onvoiceschanged = pickVoice; pickVoice();
function speak(text) {
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text); if (voice) { u.voice = voice; u.lang = voice.lang; } u.rate = 1.02;
    u.onend = done; u.onerror = done; speechSynthesis.speak(u);
  });
}
function stopSpeaking() { speechSynthesis.cancel(); }

// ---------- home wall: pinned answers ----------
async function showHome() {
  current = null;
  const board = $("board"); board.replaceChildren();
  if (chart) { chart.destroy(); chart = null; }
  const hello = el("div", "card");
  hello.append(el("span", "eyebrow", "Your home"), el("div", "headline", `Hello, ${person.label}.`),
    el("p", "say", "Hold the Space bar and ask, or play your morning brief. Pin any answer to keep it here; refresh it whenever you like."));
  board.append(hello);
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
  actions.append(el("div", "q", `You asked: “${question}”`), el("span", "sp"), pin, copy, teams);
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
