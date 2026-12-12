// Vaani main process: owns the window, the voice helper and the "brain" (Claude Code + the key server).
const { app, BrowserWindow, ipcMain, shell, clipboard } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");
const readline = require("node:readline");

app.setName("Vaani");
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, "vaani.config.json"), "utf8"));
const HELPER = app.isPackaged ? path.join(process.resourcesPath, "vaani-listen") : path.join(__dirname, "native/vaani-listen");
const SPEAKER = app.isPackaged ? path.join(process.resourcesPath, "vaani-speak") : path.join(__dirname, "native/vaani-speak");

// The company this app serves and its pack (companies/<id>/): people, roles, suggestions and briefs live there,
// not in the code. Demo sign-in: in the real product people come from the company's work login.
const PACK = require(path.join(path.dirname(CFG.server), "company.cjs"));
const { people: PEOPLE, coming: COMING, suggest: SUGGEST, brief: BRIEF } = PACK.json("app.json");
// The company's own files on this Mac (approved answers, corrections, pins, cases) live in their own folder;
// device settings, voices and the log stay shared. TTK's files from before are moved in once.
const CO_DIR = path.join(app.getPath("userData"), "companies", PACK.id);
fs.mkdirSync(CO_DIR, { recursive: true });
if (PACK.id === "ttk-prestige") for (const f of fs.readdirSync(app.getPath("userData")).filter((f) => /^(feedback\.jsonl|training-examples\.jsonl|cases\.sqlite|finance-service-state\.json|pins-.*\.json)$/.test(f))) {
  try { if (!fs.existsSync(path.join(CO_DIR, f))) fs.renameSync(path.join(app.getPath("userData"), f), path.join(CO_DIR, f)); } catch {}
}
const CERTIFIED = ["sales_summary", "why_did_it_move", "branch_rank", "top_list", "lost_customers", "sales_trend", "month_end_forecast", "target_progress", "budget_vs_actual", "customer_history", "dealer_list", "dealer_snapshot", "category_mix", "cross_sell", "new_launches", "season_plan", "rep_rank", "search_documents", "daily_sales"];
const TASK_TOOLS = ["find_people", "create_task", "find_tasks", "add_task_note", "update_task", "check_late_tasks", "org_chart", "suggest_owner",
  "project_evidence", "find_project_member", "create_project_task", "project_tasks", "reassign_project_task"];
const BUILTINS_OFF = "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite,MultiEdit";
const LANG_NAMES = { "en-IN": "English", "hi-IN": "Hindi", "ta-IN": "Tamil", "te-IN": "Telugu", "kn-IN": "Kannada", "ml-IN": "Malayalam", "mr-IN": "Marathi", "bn-IN": "Bengali", "gu-IN": "Gujarati" };

// Everything that happens is written to ~/Library/Application Support/Vaani/vaani.log, to find problems.
const LOG = path.join(app.getPath("userData"), "vaani.log");
function log(...a) { try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, `${new Date().toISOString()} ${a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ")}\n`); } catch {} }
process.on("uncaughtException", (e) => log("main crash", e.stack || String(e)));
log("start", { version: app.getVersion(), packaged: app.isPackaged, helper: HELPER, helperExists: fs.existsSync(HELPER) });

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 940, minHeight: 640,
    titleBarStyle: "hiddenInset", backgroundColor: "#f1f3f5", title: "Vaani",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on("console-message", (e) => log("screen", e.level || "", e.message || "", e.lineNumber || ""));
  win.webContents.on("render-process-gone", (_e, d) => log("screen crashed", d));
  win.webContents.on("did-fail-load", (_e, code, desc) => log("screen failed to load", code, desc));
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "renderer/index.html"));
  return win;
}
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST && !process.env.VAANI_WARMTEST) app.whenReady().then(() => {
  // Open the Keychain once, now, before the window: if macOS asks to allow Vaani, it asks at start-up instead of
  // freezing Vaani in the middle of a conversation the first time a saved key is needed.
  try { const t = Date.now(); if (safeStorage.isEncryptionAvailable()) safeStorage.decryptString(safeStorage.encryptString("vaani")); log("keychain ready", { ms: Date.now() - t }); } catch (e) { log("keychain", e.message); }
  if (!app.isPackaged && process.platform === "darwin") app.dock.setIcon(path.join(__dirname, "build/vaani.png"));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
// On a Mac, closing the window keeps Vaani running in the Dock; clicking the Dock icon opens it again.
app.on("window-all-closed", () => { if (process.platform !== "darwin" || process.env.VAANI_SELFTEST || process.env.VAANI_UITEST || process.env.VAANI_WARMTEST) app.quit(); });

ipcMain.handle("people", () => ({ company: PACK.company.name, people: Object.entries(PEOPLE).map(([id, p]) => ({ id, label: p.label, scope: p.scope })), coming: COMING, suggest: SUGGEST, brief: BRIEF }));

// ---------- voice in ----------
ipcMain.handle("languages", () => new Promise((resolve) => {
  const fallback = [{ id: "en-IN", name: "English" }];
  const p = spawn(HELPER, ["--list"]); let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("error", () => resolve(fallback));
  p.on("close", () => {
    try { const ids = JSON.parse(out).list.split(",").filter(Boolean); resolve(ids.length ? ids.map((id) => ({ id, name: LANG_NAMES[id] || id })) : fallback); }
    catch { resolve(fallback); }
  });
}));

// ---------- hearing, second pass: Whisper on this Mac ----------
// Apple's recogniser shows the words live and notices the pause that ends a sentence; then Whisper (kept loaded
// in the background, on this Mac) hears the same recording again, with the company's own names as a hint, and
// its words are the ones Vaani acts on. If Whisper is missing, slow or unsure, Apple's words are used.
const WHISPER = { bin: CFG.whisperServer, model: CFG.whisperModel, port: 8178, wait: 2500 };
let whisperProc = null, whisperReady = null;
const whisperUp = () => fetch(`http://127.0.0.1:${WHISPER.port}/`, { signal: AbortSignal.timeout(800) }).then((r) => r.status < 500).catch(() => false);
function startWhisper() {
  if (whisperReady) return whisperReady;
  if (!WHISPER.bin || !WHISPER.model || !fs.existsSync(WHISPER.bin) || !fs.existsSync(WHISPER.model)) return (whisperReady = Promise.resolve(false));
  whisperReady = (async () => {
    if (await whisperUp()) return true; // already running (e.g. left from an earlier start)
    // --audio-ctx 1000: Whisper looks at about 20 seconds of sound instead of 30, which halves its time for a
    // short question. Anything longer is cut off, and then Apple's words are used (see whisperHear).
    whisperProc = spawn(WHISPER.bin, ["-m", WHISPER.model, "--host", "127.0.0.1", "--port", String(WHISPER.port), "-t", "6", "--audio-ctx", "1000"], { stdio: "ignore" });
    whisperProc.on("exit", (code) => { log("whisper exit", code); whisperProc = null; whisperReady = null; });
    for (let i = 0; i < 60; i++) { if (await whisperUp()) { log("whisper ready"); return true; } await new Promise((r) => setTimeout(r, 500)); }
    return false;
  })();
  return whisperReady;
}
app.on("before-quit", () => { try { whisperProc?.kill("SIGTERM"); } catch {} });
// The company's names (channels, product groups, biggest customers, places) from the morning copy.
const WORDS = path.join(CO_DIR, "words.txt");
let vocabPrompt = "";
function refreshVocab() {
  const p = spawn(CFG.node, [path.join(path.dirname(CFG.server), "../scripts/vocab.js")], { env: { ...process.env, VAANI_COMPANY: PACK.id, PATH: `${path.dirname(CFG.node)}:/usr/bin:/bin` } });
  let out = ""; p.stdout.on("data", (d) => { out += d; });
  p.on("error", () => {});
  p.on("close", () => {
    const names = out.split("\n").map((x) => x.trim()).filter(Boolean);
    if (!names.length) return;
    fs.mkdirSync(CO_DIR, { recursive: true }); fs.writeFileSync(WORDS, names.join("\n") + "\n");
    vocabPrompt = `Vaani. ${names.slice(0, 40).join(", ")}.`;
    log("vocab", { names: names.length });
  });
}
try { const n = fs.readFileSync(WORDS, "utf8").split("\n").filter(Boolean); vocabPrompt = `Vaani. ${n.slice(0, 40).join(", ")}.`; } catch {}
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST) app.whenReady().then(() => { startWhisper(); refreshVocab(); });
// The recording with its silence cut off at both ends (keeping a little), so Whisper never "hears" words in the
// quiet after someone stops talking. 16-bit mono WAV; returns the trimmed copy, or the original if it cannot.
function trimSilence(file) {
  try {
    const b = fs.readFileSync(file); let off = 12, data = null;
    while (off + 8 <= b.length) { const id = b.toString("ascii", off, off + 4), n = b.readUInt32LE(off + 4); if (id === "data") { data = { at: off + 8, n: Math.min(n, b.length - off - 8) }; break; } off += 8 + n + (n % 2); }
    if (!data) return file;
    const rate = 16000, frame = 320, frames = Math.floor(data.n / 2 / frame); if (frames < 10) return file;
    const rms = []; for (let f = 0; f < frames; f++) { let s = 0; for (let i = 0; i < frame; i++) { const v = b.readInt16LE(data.at + (f * frame + i) * 2) / 32768; s += v * v; } rms.push(Math.sqrt(s / frame)); }
    const peak = Math.max(...rms), floor = [...rms].sort((x, y) => x - y)[Math.floor(frames * 0.1)];
    const voiced = (v) => v > Math.max(peak * 0.12, floor * 4, 0.005);
    let first = rms.findIndex(voiced), last = rms.length - 1 - [...rms].reverse().findIndex(voiced);
    if (first < 0) return file;
    first = Math.max(0, first - 10); last = Math.min(frames - 1, last + 15); // 0.2 s before, 0.3 s after
    if (first === 0 && last >= frames - 2) return file;
    const pcm = b.subarray(data.at + first * frame * 2, data.at + (last + 1) * frame * 2);
    const head = Buffer.alloc(44); head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
    const out = file.replace(/\.wav$/, ".trim.wav"); fs.writeFileSync(out, Buffer.concat([head, pcm])); return out;
  } catch { return file; }
}
/** Whisper's words for a finished recording, or null (missing, slow, empty or looking made up). When Apple caught
 *  little or nothing (Hindi said while Vaani listens in English, a quiet voice), Whisper still listens and works out
 *  the language itself. */
async function whisperHear(file, lang, apple) {
  if (!(await startWhisper())) return null;
  const clip = trimSilence(file);
  try {
    const form = new FormData();
    form.append("file", new Blob([fs.readFileSync(clip)], { type: "audio/wav" }), "said.wav");
    // Hindi words in an English conversation ("Jaipur branch mein pichle 6 mahine ka"): told "English", Whisper
    // translates them into odd English, so it is told "Hindi" then and writes what was said.
    const mixed = (apple.toLowerCase().match(/\b(mein|ka|ki|ke|hai|hain|kya|kaisa|kaise|kitna|kitne|pichle|pichhle|batao|bataiye|dikhao|aur|sirf|wala|wali|kyon|kyun|mahine|saal|hafte)\b/g) || []).length >= 2;
    const aw = apple.trim() ? apple.trim().split(/\s+/).length : 0;
    form.append("response_format", "text"); form.append("language", lang.startsWith("hi") || mixed ? "hi" : aw < 3 ? "auto" : "en");
    form.append("temperature", "0"); form.append("beam_size", "1");
    if (vocabPrompt) form.append("prompt", vocabPrompt);
    const r = await fetch(`http://127.0.0.1:${WHISPER.port}/inference`, { method: "POST", body: form, signal: AbortSignal.timeout(WHISPER.wait) });
    if (!r.ok) return null;
    const t = (await r.text()).replace(/\s+/g, " ").trim();
    // Whisper sometimes invents words on near-silence ("Thank you.", "[BLANK_AUDIO]"): keep Apple's words then.
    if (!t || /^[[(].*[\])]$/.test(t) || /thanks? (you )?for watching|subscribe|subtitles? by|^(thank you|you|bye)[.!]?$/i.test(t)) return null;
    const ww = t.split(" ").length;
    // Made up (Whisper sometimes adds a sentence nobody said at the end), or a long question cut short.
    if (aw >= 3 && (ww > aw * 1.6 + 3 || (aw >= 8 && ww < aw * 0.6))) return null;
    if (aw < 3 && ww > 40) return null;
    return t;
  } catch { return null; } finally { if (clip !== file) fs.rm(clip, () => {}); }
}

let listener = null;
// What the helper prints, passed to the screen; a finished turn with a recording is heard again by Whisper first.
// ---------- who is speaking: voiceprints on this Mac (../src/speaker.js), used in meetings ----------
let spkProc = null, spkSeq = 0; const spkWait = new Map();
function speakerAsk(req, ms = 3000) {
  if (process.env.VAANI_UITEST || process.env.VAANI_SELFTEST) return Promise.resolve({ error: "off" });
  if (!spkProc) {
    spkProc = spawn(CFG.node, [path.join(path.dirname(CFG.server), "speaker.js"), "--serve"], { env: { ...process.env, VAANI_COMPANY: PACK.id }, stdio: ["pipe", "pipe", "pipe"] });
    readline.createInterface({ input: spkProc.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } const w = spkWait.get(m.rid); if (w) { spkWait.delete(m.rid); w(m); } });
    spkProc.stderr.on("data", (d) => log("speaker", String(d).slice(0, 200)));
    spkProc.on("close", () => { spkProc = null; for (const w of spkWait.values()) w({ error: "stopped" }); spkWait.clear(); });
  }
  const id = ++spkSeq;
  return new Promise((resolve) => {
    const t = setTimeout(() => { spkWait.delete(id); resolve({ error: "slow" }); }, ms);
    spkWait.set(id, (m) => { clearTimeout(t); resolve(m); });
    spkProc.stdin.write(JSON.stringify({ ...req, rid: id }) + "\n"); // rid, not id: a person's id travels as id
  });
}
app.on("before-quit", () => { try { spkProc?.kill(); } catch {} });
// The last sentence's recording is kept until the next one, so "remember my voice" can learn from it.
let lastHeardWav = null;
function keepHeard(file) { if (lastHeardWav && lastHeardWav !== file) fs.rm(lastHeardWav, () => {}); lastHeardWav = file; }
const voiceprintsExist = () => fs.existsSync(path.join(path.dirname(CFG.server), "../data/companies", PACK.id, "voiceprints.json"));
ipcMain.handle("voice:enroll", async (_e, { id, name }) => {
  if (!lastHeardWav || !fs.existsSync(lastHeardWav)) return { ok: false, error: "I did not catch that recording. Say it again, please." };
  const r = await speakerAsk({ cmd: "enroll", id, name, file: lastHeardWav }, 30000);
  log("voice enroll", { id, ok: r.ok, samples: r.samples, error: r.error });
  return r;
});
// Late tasks for the heads-up (the demo board while it is on; Voice to Tick later).
ipcMain.handle("tasks:late", async (_e, personId) => {
  const person = PEOPLE[personId]; if (!person || !readSettings().demoBoard) return [];
  try { const { lateFor } = await import(require("node:url").pathToFileURL(path.join(path.dirname(CFG.server), "demo-board.js")).href); return lateFor(person.key); }
  catch (e) { log("late tasks failed", e.message); return []; }
});
ipcMain.handle("org:find", async (_e, q) => {
  const { findOrgPeople } = await import(require("node:url").pathToFileURL(path.join(path.dirname(CFG.server), "org.js")).href);
  return findOrgPeople(q).slice(0, 5).map((p) => ({ id: p.id, name: p.name, title: p.title }));
});

function hearing(send, lang) {
  let finalDone = Promise.resolve();
  return {
    line(m) {
      if (m.type !== "final" || !m.audio) return send(m);
      finalDone = (async () => {
        // Who said it (only when voiceprints exist), worked out alongside the listening.
        const who = voiceprintsExist() ? speakerAsk({ cmd: "identify", file: m.audio }) : Promise.resolve({});
        const withWho = async (msg) => { const r = await who; if (r.speaker) log("speaker heard", r.speaker); return r.speaker ? { ...msg, speaker: r.speaker } : msg; };
        // When Apple's words already make a clear everyday question for the fast lane, they are used at once:
        // hearing it again with Whisper would only add half a second. Anything less certain goes to Whisper.
        const person = PEOPLE[currentPerson];
        if (person && (m.text || "").trim().split(/\s+/).length >= 3) {
          const quick = await fastAsk(person, m.text, lang);
          if (quick.spec && quick.intent?.explicit) { log("heard clearly", { apple: m.text }); const { audio: _a, ...rest } = m; send(await withWho(rest)); keepHeard(m.audio); return; }
        }
        const t0 = Date.now(), w = await whisperHear(m.audio, lang, m.text || "");
        log("whisper", { ms: Date.now() - t0, apple: m.text, whisper: w });
        const { audio: _a, ...rest } = m;
        send(await withWho(w ? { ...rest, text: w, apple: m.text } : rest));
        keepHeard(m.audio);
      })();
    },
    done: () => finalDone, // the last words (after Whisper) come before "ended"
  };
}
// ---------- is that a human voice? Silero on this Mac (../src/vad.js) ----------
// The mic helper sends what it hears to a small speech detector; its "speech started / stopped" replaces the
// loudness rule for ending a turn, and lets Vaani lower its voice the moment someone starts talking over it.
const VAD_MODEL = path.join(path.dirname(CFG.server), "../models/vad/silero_vad.onnx");
const vadOn = () => !process.env.VAANI_NOVAD && fs.existsSync(VAD_MODEL);
function withVad(proc, onChange) {
  if (!proc.stdio[3]) return;
  const w = spawn(CFG.node, [path.join(path.dirname(CFG.server), "vad.js")], { stdio: ["pipe", "pipe", "pipe"] });
  proc.stdio[3].on("error", () => {}); w.stdin.on("error", () => {}); w.on("error", (err) => log("vad error", err.message));
  proc.stdio[3].pipe(w.stdin);
  readline.createInterface({ input: w.stdout }).on("line", (l) => {
    const [s, ms] = l.split(" ");
    try { if (proc.exitCode === null) proc.stdin.write(`voice ${s}\n`); } catch {}
    log("vad", { speech: s === "1", ms: Number(ms) }); onChange?.(s === "1", Number(ms));
  });
  w.stderr.on("data", (d) => log("vad", String(d).slice(0, 200)));
  proc.on("exit", () => { try { w.kill(); } catch {} });
}
const vadArgs = () => (vadOn() ? ["--vad"] : []);
const helperStdio = () => ["pipe", "pipe", "pipe", vadOn() ? "pipe" : "ignore"];
const helperExtra = (wav) => [...(fs.existsSync(WORDS) ? ["--words", WORDS] : []), ...(WHISPER.model ? ["--record", wav] : [])];
ipcMain.handle("listen:start", (e, lang, auto) => {
  if (listener) return true;
  if (!LANG_NAMES[lang]) lang = "en-IN";
  const send = (m) => { log("voice", m); if (!e.sender.isDestroyed()) e.sender.send("listen:event", m); };
  log("voice start", lang);
  // Hands-free: a finished sentence is answered after a 1-second pause, like a person would (a word or two waits
  // 2.3 seconds, and a sentence that stops on "about", "the", "ka"… waits 4.8); 8 seconds of silence ends listening.
  // Someone who was only taking a breath is caught by the joining of words said after a pause (renderer.js).
  const wav = path.join(app.getPath("temp"), `vaani-heard-${process.pid}-${Date.now()}.wav`);
  listener = spawn(HELPER, [...(auto ? [lang, "--auto", "1.0", "8"] : [lang]), ...helperExtra(wav), ...vadArgs()], { stdio: helperStdio() });
  withVad(listener);
  const hear = hearing(send, lang);
  readline.createInterface({ input: listener.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } hear.line(m); });
  listener.on("error", (err) => send({ type: "error", message: `The voice helper did not start: ${err.message}` }));
  listener.stderr.on("data", (d) => log("voice stderr", String(d)));
  listener.on("exit", (code, signal) => {
    log("voice exit", { code, signal });
    if (signal) send({ type: "error", message: "Voice stopped unexpectedly. macOS may need permission for Vaani in System Settings, Privacy and Security." });
    hear.done().then(() => send({ type: "ended" })); listener = null;
  });
  return true;
});

// ---------- cutting in by talking: Vaani talks and listens at once ----------
// Vaani's voice is played by the speech helper itself, through an audio engine with Apple's echo cancellation, so
// the microphone can stay open while Vaani talks without hearing it through the speakers. Words that are plainly
// the person's (not an echo of what Vaani is saying, voice-logic.js) stop Vaani at once, and the same helper
// carries on listening to the rest of the person's sentence, which then goes to Whisper like any other turn.
const VoiceLogic = require(path.join(__dirname, "renderer", "voice-logic.js"));
let duplex = null;
function startDuplex(e, lang) {
  if (duplex && !duplex.dead) return duplex;
  if (!LANG_NAMES[lang]) lang = "en-IN";
  const send = (m) => { log("voice", m); if (!e.sender.isDestroyed()) e.sender.send("listen:event", m); };
  const wav = path.join(app.getPath("temp"), `vaani-heard-${process.pid}-${Date.now()}.wav`);
  const proc = spawn(HELPER, [lang, "--auto", "1.0", "8", "--duplex", ...helperExtra(wav), ...vadArgs()], { stdio: helperStdio() });
  const d = duplex = { proc, waits: new Map(), barged: false, dead: false, said: "", hear: hearing(send, lang), voiceAt: 0, ducked: false, pieces: [] };
  // Someone starts speaking while Vaani talks: lower Vaani's voice at once, like a person who hears they are being
  // interrupted; full stop comes when their words show it is really them (barge), else the voice comes back.
  withVad(proc, (speaking) => {
    if (d.barged || d.dead) return;
    const unduck = () => { if (d.ducked) { d.ducked = false; try { proc.stdin.write("duck 0\n"); } catch {} } };
    // At most 1.2 seconds per start of speech: in a room where others are talking, Vaani does not stay quiet.
    if (speaking) { d.voiceAt = Date.now(); if (d.waits.size && !d.ducked && !d.duckSpent) { d.ducked = d.duckSpent = true; try { proc.stdin.write("duck 1\n"); } catch {} clearTimeout(d.duckTimer); d.duckTimer = setTimeout(() => { if (!d.barged) unduck(); }, 1200); } }
    else { d.duckSpent = false; clearTimeout(d.duckTimer); unduck(); }
  });
  log("duplex start", lang);
  readline.createInterface({ input: proc.stdout }).on("line", (l) => {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.type === "played") { if (m.ok !== "0") { const pc = d.pieces.find((x) => x.file === m.file); if (pc) pc.heard = true; } const w = d.waits.get(m.file); if (w) { d.waits.delete(m.file); w(m.ok !== "0"); } return; }
    if (m.type === "done" || m.type === "barging" || m.type === "ready" && !d.barged) return;
    if (m.type === "error") { log("duplex error", m.message); return; }
    if (m.talking) {
      if (d.barged) return;
      if (!VoiceLogic.isCuttingIn(m.text, d.said, 2)) /* echo-cancelled, so two new words are enough */ { if (m.text !== d.lastHeard) log("duplex heard", m.text.slice(-120)); d.lastHeard = m.text; return; } // Vaani hearing itself
      d.barged = true; proc.stdin.write("barge\n");
      // What the person actually heard before cutting in: the next answer should not assume they heard the rest.
      const heardText = d.pieces.filter((x) => x.heard).map((x) => x.text).join(" ").trim(), missed = d.pieces.filter((x) => !x.heard).map((x) => x.text).join(" ").trim();
      if (missed) cutOff.set(currentPerson, { heard: heardText.slice(-400), missed: missed.slice(0, 400), at: Date.now() });
      log("barge", { heard: m.text, ms_since_voice: d.voiceAt ? Date.now() - d.voiceAt : null, ducked: d.ducked });
      // Vaani stops at once and drops what was queued; the screen is told it is listening, then that speech ended.
      speakSeq++; chain = Promise.resolve(); queued = 0;
      for (const w of d.waits.values()) w(false); d.waits.clear();
      listener = proc;
      send({ type: "ready", barge: true });
      if (voicing) { announce(voicing, "end", ""); voicing = null; }
      send({ type: "partial", text: m.text });
      return;
    }
    if (d.barged) d.hear.line(m);
  });
  proc.stderr.on("data", (x) => log("duplex stderr", String(x).slice(0, 300)));
  proc.on("error", (err) => log("duplex spawn error", err.message));
  proc.on("exit", (code, signal) => {
    log("duplex exit", { code, signal, barged: d.barged });
    d.dead = true; if (duplex === d) duplex = null;
    for (const w of d.waits.values()) w(false); d.waits.clear();
    if (d.barged) { d.hear.done().then(() => send({ type: "ended" })); if (listener === proc) listener = null; }
  });
  return d;
}
function playDuplex(d, file, text) {
  return new Promise((resolve) => {
    if (d.dead || d.barged) return resolve(false);
    d.waits.set(file, resolve); d.said += " " + text; d.pieces.push({ file, text, heard: false });
    try { d.proc.stdin.write(`play ${file}\t${text.replace(/[\t\n]+/g, " ")}\n`); } catch { d.waits.delete(file); resolve(false); }
  });
}
function hushDuplex() { const d = duplex; if (!d || d.barged) return; d.dead = true; duplex = null; try { d.proc.stdin.write("hush\n"); } catch {} for (const w of d.waits.values()) w(false); d.waits.clear(); }
ipcMain.handle("listen:stop", () => { if (listener) listener.stdin.write("stop\n"); return true; });

// ---------- voice out: Apple's own voices, best quality first ----------
ipcMain.handle("voices", () => new Promise((resolve) => {
  const p = spawn(SPEAKER, ["--voices"]); let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("error", () => resolve([]));
  p.on("close", () => resolve(out.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)));
}));
// ---------- voice out: ElevenLabs (with the owner's key), else Microsoft's free voices, else the Mac voice ----------
// Microsoft's voices were chosen by the owner on 2026-11-24 knowing the text goes to Microsoft; ElevenLabs
// is used only once the owner saves an ElevenLabs key in Settings (the text then goes to ElevenLabs).
const { safeStorage } = require("electron");
const NEURAL = { "en-IN": { female: "en-IN-NeerjaExpressiveNeural", male: "en-IN-PrabhatNeural" }, "hi-IN": { female: "hi-IN-SwaraNeural", male: "hi-IN-MadhurNeural" } };
const SETTINGS_FILE = path.join(app.getPath("userData"), "settings.json");
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")); } catch { return {}; } };
const writeSettings = (s) => fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2));
function elKey() {
  const s = readSettings();
  if (!s.elKeyEnc) return null;
  try { return safeStorage.decryptString(Buffer.from(s.elKeyEnc, "base64")); } catch { return null; }
}
/** Which engine and voice will speak, for a language and gender. */
function voiceFor(lang, gender) {
  const s = readSettings(), g = gender === "male" ? "male" : "female";
  if (s.provider === "elevenlabs" && s.el?.[g] && elKey()) return { engine: "elevenlabs", id: s.el[g], model: s.el.model || "eleven_flash_v2_5" };
  return { engine: "microsoft", id: (NEURAL[lang] || NEURAL["en-IN"])[g] };
}
let speaking = null, speakSeq = 0;
function play(cmd, args, input) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args); speaking = p;
    p.on("error", (err) => { log("speak error", cmd, err.message); resolve(false); });
    p.on("close", (code, signal) => { if (speaking === p) speaking = null; resolve(code === 0 || !!signal); });
    if (input != null) p.stdin.end(input);
  });
}
function microsoftTTS(text, voice, file) {
  return new Promise((resolve) => {
    const env = { ...process.env, PATH: `${path.dirname(CFG.uv || "/opt/homebrew/bin/uv")}:/usr/bin:/bin`, HOME: os.homedir() };
    const p = spawn(CFG.uv || "/opt/homebrew/bin/uv", ["run", "--quiet", "--with", "edge-tts", "edge-tts", "--voice", voice, "--file", "-", "--write-media", file], { env });
    let err = "";
    const t = setTimeout(() => p.kill("SIGTERM"), 15000);
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", (e) => { clearTimeout(t); log("microsoft voice error", e.message); resolve(false); });
    p.on("close", (code) => { clearTimeout(t); if (code !== 0) log("microsoft voice failed", code, err.slice(0, 300)); resolve(code === 0 && fs.existsSync(file) && fs.statSync(file).size > 1000); });
    p.stdin.end(text);
  });
}
let lastElError = null;
// How the ElevenLabs voice is spoken (Settings may later offer a choice; samples: VAANI_VOICE_SAMPLES below).
const VOICE_FEEL = { stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true };
const elevenBody = (text, v, around = {}) => JSON.stringify({ text, model_id: v.model, voice_settings: v.settings || VOICE_FEEL,
  ...(around.previous ? { previous_text: around.previous } : {}), ...(around.next ? { next_text: around.next } : {}) });
// The first sentence of an answer in a conversation is streamed: ElevenLabs sends raw 24 kHz samples as it makes
// them, they are written to a file, and the speech helper plays them while the rest is still arriving (about half a
// second sooner than waiting for the whole sentence). False when nothing came, so the caller can fall back.
function streamDuplex(d, text, v, around) {
  return new Promise(async (resolve) => {
    if (d.dead || d.barged) return resolve(false);
    const pcm = path.join(app.getPath("temp"), `vaani-stream-${process.pid}-${Date.now()}.pcm`);
    fs.writeFileSync(pcm, "");
    d.waits.set(pcm, (ok) => { fs.rm(pcm, () => {}); resolve(ok); }); d.said += " " + text; d.pieces.push({ file: pcm, text, heard: false });
    try { d.proc.stdin.write(`pcm ${pcm}\t${text.replace(/[\t\n]+/g, " ")}\n`); } catch { d.waits.delete(pcm); return resolve(false); }
    let bytes = 0;
    try {
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(v.id)}/stream?output_format=pcm_24000&optimize_streaming_latency=2`, {
        method: "POST", headers: { "xi-api-key": elKey(), "content-type": "application/json" }, body: elevenBody(text, v, around), signal: AbortSignal.timeout(20000) });
      if (!r.ok) log("elevenlabs stream failed", r.status, (await r.text()).slice(0, 200));
      else { const fd = fs.openSync(pcm, "a"); const t0 = Date.now(); for await (const chunk of r.body) { if (!bytes) log("stream first audio", { ms: Date.now() - t0 }); fs.writeSync(fd, chunk); bytes += chunk.length; if (d.barged) break; } fs.closeSync(fd); }
    } catch (e) { log("elevenlabs stream error", e.message); }
    try { d.proc.stdin.write(`pcmend ${pcm}\n`); } catch { d.waits.delete(pcm); resolve(bytes > 0); }
  });
}
async function elevenTTS(text, v, file, key = elKey(), around = {}) {
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(v.id)}?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      // previous_text / next_text keep the tone flowing when an answer is spoken in pieces.
      body: elevenBody(text, v, around),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) { const body = await r.text(); log("elevenlabs failed", r.status, body.slice(0, 300)); lastElError = /ivc_not_permitted|cloned voices/i.test(body) ? "This voice is an instant clone, which your ElevenLabs plan does not allow. Pick another voice." : /quota|credits/i.test(body) ? "Your ElevenLabs credits have run out." : `ElevenLabs refused (${r.status}).`; return false; }
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    return fs.statSync(file).size > 1000;
  } catch (e) { log("elevenlabs error", e.message); return false; }
}
const synth = (text, v, file) => (v.engine === "elevenlabs" ? elevenTTS(text, v, file) : microsoftTTS(text, v.id, file));
const announce = (e, state, text) => { try { if (!e.sender.isDestroyed()) e.sender.send("speak:state", { state, text }); } catch {} };
// An answer is spoken a piece at a time: the first sentence is made and starts playing while the rest are still
// being made, so Vaani starts talking a second or two sooner. "append" adds to what is already being said (the
// rest of an answer that arrived after its first sentence); otherwise a new reply cuts off the old one.
function pieces(text) {
  const parts = text.split(/(?<=[.!?।])\s+/).map((x) => x.trim()).filter(Boolean), out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && (out.length === 1 ? last.length < 30 : (last + " " + p).length < 240)) out[out.length - 1] = last + " " + p; else out.push(p);
  }
  return out.length ? out : [text];
}
let chain = Promise.resolve(), queued = 0, voicing = null; // voicing: who was told "start" and not yet "end"
// Stops whatever is queued; the screen is told the speech ended, so it never waits for an "end" that won't come.
function resetVoice() { speakSeq++; chain = Promise.resolve(); queued = 0; hushDuplex(); if (speaking) speaking.kill("SIGTERM"); if (voicing) { announce(voicing, "end", ""); voicing = null; } }
async function makePiece(text, v, file, around, lang, gender) {
  let ok = v.engine === "elevenlabs" ? await elevenTTS(text, v, file, elKey(), around) : await microsoftTTS(text, v.id, file);
  if (!ok && v.engine === "elevenlabs") ok = await microsoftTTS(text, (NEURAL[lang] || NEURAL["en-IN"])[gender === "male" ? "male" : "female"], file);
  return ok;
}
ipcMain.handle("speak", async (_e, { text, gender, lang, fallbackId, append, duplex: both }) => {
  if (process.env.VAANI_UITEST) return true; // screen tests stay silent
  text = String(text || "").slice(0, 2000);
  if (!text.trim()) return true;
  if (!append) resetVoice();
  if (both) startDuplex(_e, lang); // started now, so its echo cancellation is ready when the first piece is
  const seq = speakSeq, v = voiceFor(lang, gender), list = pieces(text);
  if (append) chain = chain.then(() => fillerDone); // never on top of "let me check"
  let made = Promise.resolve(true), mine = chain;
  queued += list.length;
  list.forEach((piece, i) => {
    const file = path.join(app.getPath("temp"), `vaani-say-${process.pid}-${seq}-${Date.now()}-${i}.mp3`);
    // Made one after another (ahead of playback), played in order. The first piece of a new reply in a conversation is
    // streamed instead, while it plays.
    const around = { previous: list[i - 1], next: list[i + 1] };
    const stream = i === 0 && !append && both && v.engine === "elevenlabs";
    const ready = stream ? Promise.resolve("stream") : (made = made.then(() => (seq === speakSeq ? makePiece(piece, v, file, around, lang, gender) : false)));
    mine = chain = chain.then(async () => {
      const ok = await ready;
      if (seq !== speakSeq) return;
      if (!voicing) { voicing = _e; announce(_e, "start", text); }
      const d = both && duplex && !duplex.dead ? duplex : null;
      if (ok === "stream") {
        log("spoke", { engine: v.engine, voice: v.id, pieces: list.length, duplex: !!d, streamed: true });
        const played = d ? await streamDuplex(d, piece, v, around) : false;
        if (!played && seq === speakSeq && !(d && d.barged)) { // nothing streamed: make it the usual way
          if (await makePiece(piece, v, file, around, lang, gender)) { const d2 = both && duplex && !duplex.dead ? duplex : null; if (d2) await playDuplex(d2, file, piece); else await play("/usr/bin/afplay", [file]); fs.rm(file, () => {}); }
        }
      } else if (ok) { if (i === 0) log("spoke", { engine: v.engine, voice: v.id, pieces: list.length, duplex: !!d }); if (d) await playDuplex(d, file, piece); else await play("/usr/bin/afplay", [file]); fs.rm(file, () => {}); }
      else { if (i === 0) log("spoke", { engine: "mac", voice: fallbackId }); if (d) d.said += " " + piece; await play(SPEAKER, [String(fallbackId || ""), "1"], piece); }
      if (seq === speakSeq && --queued === 0) { voicing = null; announce(_e, "end", text); if (duplex && !duplex.barged) { const dd = duplex; dd.dead = true; duplex = null; try { dd.proc.stdin.write("end\n"); } catch {} } }
    });
  });
  await mine;
  return true;
});

// ---------- Settings: which brain answers (Claude, or the company's own model server) ----------
const stopBrains = () => { for (const b of brains.values()) b.stop(); brains.clear(); };
ipcMain.handle("own:get", () => { const s = readSettings(); return { brain: s.brain === "own" ? "own" : "claude", url: s.own?.url || "", model: s.own?.model || "", hasKey: !!s.own?.keyEnc }; });
// Checks the server, picks its model if none was typed, and keeps the key encrypted on this Mac.
ipcMain.handle("own:save", async (_e, { url, model, key }) => {
  const s = readSettings(), base = v1(url);
  if (!base) { delete s.own; s.brain = "claude"; writeSettings(s); stopBrains(); return { ok: true, removed: true }; }
  key = String(key || "").trim();
  const useKey = key || ownKey();
  let models = [];
  try {
    const r = await fetch(`${base}/models`, { headers: useKey ? { authorization: `Bearer ${useKey}` } : {}, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 403) return { ok: false, error: "The server refused the access key." };
    if (!r.ok) return { ok: false, error: `The server answered with an error (${r.status}). Check the address.` };
    models = ((await r.json()).data || []).map((m) => m.id);
  } catch { return { ok: false, error: "Could not reach that address. Check it, and that the server is switched on." }; }
  model = String(model || "").trim() || models[0] || "";
  if (!model) return { ok: false, error: "The server has no model loaded yet." };
  if (models.length && !models.includes(model)) return { ok: false, error: `That server does not have "${model}". It has: ${models.join(", ")}.` };
  if (key && !safeStorage.isEncryptionAvailable()) return { ok: false, error: "This Mac cannot store the key securely." };
  s.own = { url: base, model, keyEnc: key ? safeStorage.encryptString(key).toString("base64") : s.own?.keyEnc };
  writeSettings(s); stopBrains(); log("own model saved", { url: base, model });
  return { ok: true, model, models };
});
// One tiny question to the model, timed, so people can see it answers and how fast.
ipcMain.handle("own:test", async () => {
  const own = readSettings().own;
  if (!own?.url) return { ok: false, error: "Save the server address first." };
  const t0 = Date.now();
  try {
    const key = ownKey();
    const r = await fetch(`${own.url}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(60000),
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: own.model, messages: [{ role: "user", content: "Reply with just the word: ready" }], max_tokens: 10, chat_template_kwargs: { enable_thinking: false } }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: r.status === 401 || r.status === 403 ? "The server refused the access key." : `The server answered with an error (${r.status}).` };
    return { ok: true, ms: Date.now() - t0, reply: String(j.choices?.[0]?.message?.content || "").trim().slice(0, 60), model: own.model };
  } catch { return { ok: false, error: "No answer from the server. Check it is switched on." }; }
});
ipcMain.handle("own:use", (_e, which) => {
  const s = readSettings();
  if (which === "own" && !s.own?.url) return { ok: false, error: "Save your own model's server first." };
  s.brain = which === "own" ? "own" : "claude"; writeSettings(s); stopBrains(); log("brain chosen", s.brain);
  return { ok: true };
});

// ---------- Settings: voice service, ElevenLabs key (kept encrypted in the Mac keychain) and voices ----------
ipcMain.handle("settings:get", () => {
  const s = readSettings();
  return { provider: s.provider || "microsoft", el: s.el || {}, hasKey: !!elKey(), encryption: safeStorage.isEncryptionAvailable() };
});
ipcMain.handle("settings:set", (_e, patch) => {
  const s = readSettings();
  if (patch.provider) s.provider = patch.provider === "elevenlabs" ? "elevenlabs" : "microsoft";
  if (patch.el) s.el = { ...(s.el || {}), ...patch.el };
  writeSettings(s); log("settings saved", { provider: s.provider, el: s.el });
  return true;
});
ipcMain.handle("el:key", async (_e, key) => {
  key = String(key || "").trim();
  const s = readSettings();
  if (!key) { delete s.elKeyEnc; if (s.provider === "elevenlabs") s.provider = "microsoft"; writeSettings(s); return { ok: true, removed: true }; }
  // Check the key works before keeping it.
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { ok: false, error: r.status === 401 ? "ElevenLabs did not accept this key." : `ElevenLabs answered ${r.status}.` };
  } catch (e) { return { ok: false, error: "Could not reach ElevenLabs. Check the internet connection." }; }
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: "This Mac cannot store the key securely." };
  s.elKeyEnc = safeStorage.encryptString(key).toString("base64");
  writeSettings(s); log("elevenlabs key saved");
  return { ok: true };
});
ipcMain.handle("el:voices", async () => {
  const key = elKey(); if (!key) return { error: "Save an ElevenLabs key first." };
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { error: `ElevenLabs answered ${r.status}.` };
    const j = await r.json();
    return { voices: (j.voices || []).map((v) => ({ id: v.voice_id, name: v.name, gender: v.labels?.gender || "", accent: v.labels?.accent || "", category: v.category || "" })) };
  } catch { return { error: "Could not reach ElevenLabs." }; }
});
ipcMain.handle("el:test", async (_e, { voiceId, model, lang }) => {
  const key = elKey(); if (!key) return { ok: false, error: "Save an ElevenLabs key first." };
  if (speaking) speaking.kill("SIGTERM");
  const file = path.join(app.getPath("temp"), `vaani-test-${Date.now()}.mp3`);
  const text = lang === "hi-IN" ? "नमस्ते! मैं वाणी हूँ। इस महीने की बिक्री पिछले साल से काफ़ी आगे चल रही है।" : "Hi! I'm Vaani. Good news: this month is running well ahead of last year, mostly thanks to the festive season.";
  const ok = await elevenTTS(text, { id: voiceId, model: model || "eleven_flash_v2_5" }, file, key);
  if (ok) { await play("/usr/bin/afplay", [file]); fs.rm(file, () => {}); }
  return { ok, error: ok ? null : (lastElError || "ElevenLabs could not speak with this voice.") };
});

// ---------- voice samples: VAANI_VOICE_SAMPLES=<folder> makes the same answer in several voice models and feels,
// times each one, writes them as mp3 files and quits (for choosing the voice by ear; the key stays in the app).
if (process.env.VAANI_VOICE_SAMPLES) app.whenReady().then(async () => {
  const dir = process.env.VAANI_VOICE_SAMPLES, key = elKey(), s = readSettings();
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/models", { headers: { "xi-api-key": key } });
    out.push({ models: r.ok ? (await r.json()).map((m) => m.model_id) : `models ${r.status}` });
  } catch (e) { out.push({ models: e.message }); }
  const en = "Revenue's up about twenty-seven percent this year, we're at just under two thousand five hundred crore. ARD's doing most of the heavy lifting.";
  const hi = "इस साल रेवेन्यू करीब सत्ताईस प्रतिशत बढ़ा है, लगभग पच्चीस सौ करोड़। सबसे बड़ा हाथ ARD का रहा।";
  const calm = { stability: 0.55, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true, speed: 1.05 };
  const lively = { stability: 0.3, similarity_boost: 0.8, style: 0.5, use_speaker_boost: true, speed: 1.08 };
  const variants = [["A-now", "eleven_multilingual_v2", VOICE_FEEL], ["B-calm-quicker", "eleven_multilingual_v2", calm], ["C-lively", "eleven_multilingual_v2", lively],
    ["D-turbo", "eleven_turbo_v2_5", VOICE_FEEL], ["E-flash", "eleven_flash_v2_5", VOICE_FEEL], ["F-v3", "eleven_v3", { stability: 0.5, similarity_boost: 0.8, style: 0.3, use_speaker_boost: true }]];
  for (const [gender, id] of Object.entries(s.el || {}).filter(([g]) => ["male", "female"].includes(g))) {
    for (const [name, model, settings] of variants) for (const [lang, text] of [["en", en], ["hi", hi]]) {
      if (lang === "hi" && !["A-now", "D-turbo", "E-flash", "F-v3"].includes(name)) continue;
      const file = path.join(dir, `${gender}-${name}-${lang}.mp3`), t0 = Date.now();
      const ok = await elevenTTS(text, { id, model, settings }, file, key);
      out.push({ file: path.basename(file), ok, ms: Date.now() - t0, error: ok ? null : lastElError });
    }
  }
  fs.writeFileSync(path.join(dir, "timings.json"), JSON.stringify(out, null, 1));
  app.exit(0);
});

// ---------- Voice to Tick: where tasks live. Vaani signs in like the Voice to Tick app and keeps the token encrypted ----------
function vttAuth() {
  const v = readSettings().vtt;
  if (!v?.url || !v?.tokenEnc) return null;
  try { return { url: v.url, token: safeStorage.decryptString(Buffer.from(v.tokenEnc, "base64")), me: v.me }; } catch { return null; }
}
const DEMO_LOGIN = path.join(os.homedir(), "Documents/claude/Minutes/.demo/login.json");
const isLocal = (u) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(u);
async function vttSignIn(url, email, password, code) {
  url = String(url || "").trim().replace(/\/$/, "");
  if (!/^https?:\/\//.test(url)) return { ok: false, error: "Enter the Voice to Tick server address, e.g. https://tasks.yourcompany.com" };
  let r, j;
  try {
    r = await fetch(url + "/v1/auth/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, ...(code ? { code } : {}), deviceName: "Vaani" }), signal: AbortSignal.timeout(15000) });
    j = await r.json().catch(() => ({}));
  } catch { return { ok: false, error: "Could not reach that Voice to Tick server." }; }
  if (!r.ok) return { ok: false, error: j.code === "need_code" || /code/i.test(j.error || "") ? "Enter the code from your authenticator app too." : (j.error || "Voice to Tick did not accept that sign-in.") };
  const s = readSettings();
  s.vtt = { url, tokenEnc: safeStorage.encryptString(j.token).toString("base64"), me: { name: j.me?.name || j.me?.email, role: j.me?.role, company: j.me?.companyName || "" } };
  writeSettings(s); log("voice to tick signed in", { url, role: j.me?.role });
  for (const b of brains.values()) b.stop(); brains.clear(); // the next question starts a session that can use tasks
  return { ok: true, me: s.vtt.me };
}
ipcMain.handle("vtt:status", () => { const v = vttAuth(); const s = readSettings().vtt || {}; return { connected: !!v, url: s.url || "http://localhost:8787", me: v?.me || null, demoAvailable: fs.existsSync(DEMO_LOGIN) }; });
ipcMain.handle("vtt:signin", (_e, { url, email, password, code }) => vttSignIn(url, email, password, code));
ipcMain.handle("vtt:demo", async (_e, url) => {
  // Development only: the Voice to Tick demo's own test login on this Mac, and only for a server on this Mac.
  if (!isLocal(String(url || "").trim())) return { ok: false, error: "The demo login only works with a Voice to Tick server on this Mac." };
  try { const L = JSON.parse(fs.readFileSync(DEMO_LOGIN, "utf8")); return vttSignIn(url, L.email, L.password); }
  catch { return { ok: false, error: "The Voice to Tick demo login was not found on this Mac." }; }
});
ipcMain.handle("vtt:signout", () => { const s = readSettings(); delete s.vtt; writeSettings(s); needs.forget(); for (const b of brains.values()) b.stop(); brains.clear(); return true; });

// ---------- Needs you: the questions Voice to Tick's agents ask about the tasks this person gave from Vaani ----------
// Asked and answered with the same Voice to Tick sign-in (the token stays here); without a sign-in nothing shows.
const needs = require("./needs.js");
ipcMain.handle("needs:list", async () => { const r = await needs.list(vttAuth()); if (r.problem) log("needs you", r.problem); return r; });
ipcMain.handle("needs:answer", async (_e, { id, option } = {}) => { const r = await needs.answer(vttAuth(), id, option); log("needs you answered", { ok: r.ok, status: r.status }); return r; });
// The address comes from the saved sign-in, never from the screen.
ipcMain.handle("needs:account", () => { const u = needs.accountUrl(vttAuth()?.url); if (u) shell.openExternal(u); return !!u; });

// ---------- feedback: a tester's correction kept with the exact answer, tools and receipts, for review ----------
const FEEDBACK = path.join(CO_DIR, "feedback.jsonl");
ipcMain.handle("feedback:save", (_e, f) => {
  const strip = (s) => String(s || "").replace(/\b\d{10}\b/g, "[phone]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]"); // keep personal contact details out
  const row = { id: `fb-${Date.now()}`, at: new Date().toISOString(), person: f.person, question: f.question, answer: f.spec, receipts: f.receipts,
    tools: (f.tools || []).map((t) => ({ name: t.name, input: t.input, result: strip(t.result).slice(0, 4000) })), correction: strip(f.correction),
    status: "awaiting review", note: "Check the evidence before this is used for training or evaluation." };
  fs.mkdirSync(path.dirname(FEEDBACK), { recursive: true }); fs.appendFileSync(FEEDBACK, JSON.stringify(row) + "\n");
  log("feedback saved", { id: row.id, person: f.person });
  return { ok: true, id: row.id };
});

// ---------- training examples: answers a person marked correct, kept to teach the company's own model later ----------
// Each line holds the whole worked example (question, the data steps and the answer), so it can become an
// example in the instructions or training data for the private model. They stay on this Mac.
const EXAMPLES = path.join(CO_DIR, "training-examples.jsonl");
const countExamples = () => { try { return fs.readFileSync(EXAMPLES, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
ipcMain.handle("example:save", (_e, f) => {
  const strip = (s) => String(s || "").replace(/\b\d{10}\b/g, "[phone]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]");
  const who = Object.entries(PEOPLE).find(([, p]) => p.label === f.person);
  const row = { id: `ex-${Date.now()}`, at: new Date().toISOString(), person: f.person, key: who ? who[1].key : null, lang: f.lang || "en-IN",
    question: f.question, steps: (f.tools || []).map((t) => ({ tool: t.name, asked: t.input, got: strip(t.result).slice(0, 4000) })),
    answer: f.spec, receipts: f.receipts, answered_by: readSettings().brain === "own" ? `own model (${readSettings().own?.model || "?"})` : "claude",
    approved: "marked correct in Vaani" };
  fs.mkdirSync(path.dirname(EXAMPLES), { recursive: true }); fs.appendFileSync(EXAMPLES, JSON.stringify(row) + "\n");
  log("training example saved", { id: row.id, person: f.person });
  return { ok: true, id: row.id, count: countExamples() };
});
ipcMain.handle("example:count", () => ({ count: countExamples() }));
ipcMain.handle("example:show", () => { if (fs.existsSync(EXAMPLES)) shell.showItemInFolder(EXAMPLES); else shell.openPath(CO_DIR); return true; });

// ---------- instant replies: short phrases recorded ahead in the chosen voice, played the moment you ask ----------
const PHRASES = {
  "en-IN": {
    question: () => ["Let me check that for you.", "Sure, one moment.", "Got it, pulling the numbers now.", "Okay, looking into it."],
    brief: () => [`${greeting("en")} Let me pull together your brief.`],
    hold: () => ["Still going through the numbers.", "Almost there.", "Just checking one more thing."],
    chat: () => ["Hmm, good question.", "Let me think.", "Hmm."],
    thanks: () => ["You're welcome! I'm here whenever you need me."],
    bye: () => ["Okay, talk to you soon. Bye!"],
  },
  "hi-IN": {
    question: (g) => g === "male" ? ["ज़रूर, मैं अभी देखता हूँ।", "एक पल, आंकड़े निकाल रहा हूँ।", "ठीक है, देखता हूँ।"] : ["ज़रूर, मैं अभी देखती हूँ।", "एक पल, आंकड़े निकाल रही हूँ।", "ठीक है, देखती हूँ।"],
    brief: (g) => [`${greeting("hi")} आपकी आज की रिपोर्ट तैयार ${g === "male" ? "कर रहा" : "कर रही"} हूँ।`],
    hold: (g) => [`बस एक पल, आंकड़े देख ${g === "male" ? "रहा" : "रही"} हूँ।`, "बस थोड़ा और।"],
    chat: (g) => ["हम्म, अच्छा सवाल है।", `एक सेकंड, सोचती हूँ।`.replace("सोचती", g === "male" ? "सोचता" : "सोचती")],
    thanks: () => ["आपका स्वागत है! जब ज़रूरत हो, बुला लीजिए।"],
    bye: () => ["ठीक है, फिर मिलते हैं।"],
  },
};
function greeting(l) {
  const h = new Date().getHours();
  if (l === "hi") return h < 12 ? "सुप्रभात!" : "नमस्ते!";
  return h < 12 ? "Good morning!" : h < 17 ? "Good afternoon!" : "Good evening!";
}
const CACHE = path.join(app.getPath("userData"), "voice-cache");
const clipFile = (v, text) => path.join(CACHE, `${v.engine}-${String(v.id).replace(/[^\w-]/g, "")}-${v.model || ""}-${require("node:crypto").createHash("sha1").update(text).digest("hex").slice(0, 16)}.mp3`);
const making = new Set();
async function makeClip(v, text) {
  const file = clipFile(v, text);
  if (fs.existsSync(file) || making.has(file)) return;
  making.add(file); fs.mkdirSync(CACHE, { recursive: true });
  const tmp = file + ".part.mp3";
  const ok = await synth(text, v, tmp);
  try { if (ok) fs.renameSync(tmp, file); else fs.rmSync(tmp, { force: true }); } catch {}
  making.delete(file);
}
/** Record every phrase for this language and voice in the background, so they play instantly later. */
async function prepareClips(lang, gender) {
  const v = voiceFor(lang, gender);
  for (const kind of ["question", "brief", "hold", "chat", "thanks", "bye"]) for (const t of PHRASES[lang]?.[kind](gender) || []) await makeClip(v, t);
}
ipcMain.handle("voice:prepare", (_e, lang, gender) => {
  prepareClips(lang, gender);
  // Load the speech model for this language now, without the microphone, so the first tap listens at once.
  if (!listener && LANG_NAMES[lang]) { const t = Date.now(); const w = spawn(HELPER, ["--warm", lang]); w.on("error", () => {}); w.on("exit", () => log("voice warm", { lang, ms: Date.now() - t })); }
  return true;
});
// "Let me check" plays on its own; speech appended to it (thinking aloud) waits until it has finished.
let fillerDone = Promise.resolve();
ipcMain.handle("filler", (e, args) => { const p = fillerPlay(e, args); fillerDone = p.catch(() => {}); return p; });
async function fillerPlay(e, { kind, lang, gender, duplex: both }) {
  const list = PHRASES[lang]?.[kind]?.(gender) || PHRASES["en-IN"][kind](gender);
  const text = list[Math.floor(Math.random() * list.length)];
  const file = clipFile(voiceFor(lang, gender), text);
  resetVoice();
  const seq = speakSeq;
  announce(e, "start", text);
  // In a conversation "let me check" is played with echo cancellation too, so the rest of a sentence said over it
  // is still heard.
  if (fs.existsSync(file) && both && HELPER) {
    voicing = e; const d = startDuplex(e, lang);
    await playDuplex(d, file, text);
    if (voicing === e && seq === speakSeq) { voicing = null; announce(e, "end", text); }
    if (duplex === d && !d.barged) { d.dead = true; duplex = null; try { d.proc.stdin.write("end\n"); } catch {} }
    return true;
  }
  if (fs.existsSync(file)) { await play("/usr/bin/afplay", [file]); announce(e, "end", text); return true; }
  prepareClips(lang, gender); // not recorded yet: say it with the Mac voice now, record it for next time
  if (seq === speakSeq) await play(SPEAKER, ["", "1.05"], text);
  announce(e, "end", text);
  return true;
}

ipcMain.handle("speak:stop", () => { resetVoice(); speaking = null; return true; });
ipcMain.handle("voices:settings", () => shell.openExternal("x-apple.systempreferences:com.apple.preference.universalaccess?SpokenContent"));

// ---------- the morning copy: a fast local copy of sales, refreshed when older than 12 hours ----------
const SYNC = path.join(path.dirname(CFG.server), "../scripts/sync-local.js");
let syncing = null;
function localInfo() {
  return new Promise((resolve) => {
    const p = spawn(CFG.node, [SYNC, "--info"]); let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("error", () => resolve({ exists: false }));
    p.on("close", () => { try { resolve(JSON.parse(out)); } catch { resolve({ exists: false }); } });
  });
}
function startSync(sender) {
  if (syncing) return;
  const send = (m) => { if (sender && !sender.isDestroyed()) sender.send("data:status", m); };
  log("copy refresh start");
  syncing = spawn(CFG.node, [SYNC], { env: { ...process.env, PATH: `${path.dirname(CFG.node)}:/usr/bin:/bin` } });
  readline.createInterface({ input: syncing.stdout }).on("line", (l) => { try { send({ state: "syncing", ...JSON.parse(l) }); } catch {} });
  let err = ""; syncing.stderr.on("data", (d) => { err += d; });
  syncing.on("close", async (code) => {
    syncing = null; log("copy refresh end", { code, err: err.slice(-300) });
    if (code === 0) setTimeout(warmToday, 1000);
    if (code === 0) refreshVocab();
    send({ state: code === 0 ? "ready" : "failed", ...(await localInfo()), error: code === 0 ? null : (/ESOCKET|ETIMEOUT|connect/i.test(err) ? "The database could not be reached. Is the VPN on?" : "The refresh failed.") });
  });
}
ipcMain.handle("data:info", async (e) => {
  const i = await localInfo();
  const stale = !i.exists || Date.now() - new Date(i.synced_at).getTime() > 12 * 3600 * 1000;
  if (stale && !process.env.VAANI_UITEST && !process.env.VAANI_SELFTEST) startSync(e.sender);
  return { ...i, stale, syncing: !!syncing };
});
ipcMain.handle("data:refresh", (e) => { startSync(e.sender); return true; });

// ---------- Today: what needs action, what to watch and what is going well, before anyone asks ----------
// Worked out from the morning copy by ../today (run as its own process so the screen never waits on it), with the
// person's own key. Kept until the copy changes. "Done" hides a finding for a week, "Not useful" for a month; every
// mark is also written down, so later steps can learn what each person finds useful.
const TODAY = path.join(path.dirname(CFG.server), "../scripts/today.js");
const todayFile = (personId) => path.join(CO_DIR, `today-${String(personId).replace(/[^a-z0-9-]/gi, "")}.json`);
const readMarks = (personId) => { try { return JSON.parse(fs.readFileSync(todayFile(personId), "utf8")); } catch { return {}; } };
const todayCache = new Map();
function hiddenIds(personId) {
  const now = Date.now();
  return Object.entries(readMarks(personId)).filter(([, m]) => m.until > now).map(([id]) => id);
}
function runToday(keyId, hide) {
  return new Promise((resolve) => {
    const p = spawn(CFG.node, [TODAY, "--key", keyId, ...(hide.length ? ["--hide", hide.join(",")] : [])],
      { env: { ...process.env, VAANI_COMPANY: PACK.id, PATH: `${path.dirname(CFG.node)}:/usr/bin:/bin` } });
    let out = ""; p.stdout.on("data", (d) => { out += d; });
    p.on("error", (e) => resolve({ error: e.message }));
    p.on("close", () => { try { resolve(JSON.parse(out)); } catch { resolve({ error: "Today could not be worked out." }); } });
  });
}
ipcMain.handle("today:get", (_e, personId) => getToday(personId));
async function getToday(personId) {
  const who = PEOPLE[personId]; if (!who) return { error: "Unknown person." };
  const info = await localInfo();
  if (!info.exists) return { error: "The morning copy is not on this computer yet. It is being made now; Today appears when it is ready." };
  const hide = hiddenIds(personId), ck = `${personId}|${info.synced_at}|${hide.join(",")}`;
  if (!todayCache.has(ck)) {
    const t = Date.now();
    todayCache.set(ck, runToday(who.key, hide).then((r) => { log("today", { personId, ms: Date.now() - t, action: r.action?.length, watch: r.watch?.length, good: r.good?.length, error: r.error }); if (r.error) todayCache.delete(ck); return r; }));
  }
  const t = await todayCache.get(ck);
  return t.error || t.unsupported ? t : { ...t, follow: await todayFollows(personId, t).catch((e) => { log("today follow-ups", e.message); return {}; }) };
}
// Everyone's Today is prepared in the background when Vaani starts and after each refresh of the copy, one
// person at a time, so signing in shows it at once.
async function warmToday() { for (const id of Object.keys(PEOPLE)) { try { await getToday(id); } catch {} } }
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST && !process.env.VAANI_WARMTEST) app.whenReady().then(() => setTimeout(warmToday, 4000));
ipcMain.handle("today:mark", async (_e, { personId, id, how, title }) => {
  if (!PEOPLE[personId] || !["done", "not_useful"].includes(how) || typeof id !== "string") return false;
  // Done or Not useful also ends any follow-up Vaani was keeping on it.
  try { const rt = await todayCases(), c = rt.openFor("sales", "today_finding", [recordId(personId, id)])[recordId(personId, id)]; if (c) rt.close(c.id, todayActor(personId), how === "done" ? "Marked done on the Today screen" : "Marked not useful"); } catch (e) { log("today mark close", e.message); }
  const marks = readMarks(personId), days = how === "done" ? 7 : 30;
  marks[id] = { how, until: Date.now() + days * 86400000, at: new Date().toISOString() };
  fs.writeFileSync(todayFile(personId), JSON.stringify(marks, null, 1));
  fs.appendFileSync(path.join(CO_DIR, "today-feedback.jsonl"), JSON.stringify({ at: new Date().toISOString(), person: personId, id, how, title: String(title || "").slice(0, 300) }) + "\n");
  return true;
});

// ---------- Today's Follow up and Assign, through the Sales department agent ----------
// The person chooses; the agent's standing rules (Auto, Review or Block) decide whether it happens, and every step
// is kept with its rule in the case store. Follow up: Vaani checks the finding again on the chosen day. Assign: a
// task in Voice to Tick for a colleague. Kept apart from the Finance demo (real clock, the company's own people).
const SRC_DIR = path.dirname(CFG.server);
let todayCasesReady = null;
const KEYS = PACK.json("keys.json");
function todayActor(personId) {
  const p = PEOPLE[personId], k = KEYS[p.key] || {};
  return { id: personId, name: p.label, role: k.role, branches: k.role === "branch" && k.branches?.length ? k.branches : ["*"] };
}
function todayCases() {
  if (!todayCasesReady) todayCasesReady = (async () => {
    const [{ createRuntime }, { openStore }, { createLiveSource }] = await Promise.all(["runtime.js", "store.js", "source.js"].map(agentsImport));
    return createRuntime({ store: openStore(path.join(CO_DIR, "today-cases.sqlite")), source: createLiveSource(Object.keys(PEOPLE).map(todayActor)) });
  })();
  return todayCasesReady;
}
const recordId = (personId, findingId) => `${personId}:${findingId}`;
async function todayFollows(personId, t) {
  const rt = await todayCases(), all = [...(t.action || []), ...(t.watch || [])];
  const open = rt.openFor("sales", "today_finding", all.map((f) => recordId(personId, f.id)));
  const out = {};
  for (const f of all) {
    const c = open[recordId(personId, f.id)]; if (!c) continue;
    const done = rt.store.all("SELECT action, payload, status FROM proposals WHERE case_id = ? AND status = 'executed' ORDER BY created_at", c.id).map((x) => ({ ...x, payload: JSON.parse(x.payload) }));
    const task = done.filter((x) => x.action === "create_internal_task").at(-1)?.payload;
    out[f.id] = { case: c.id, status: c.status, recheck_at: c.status === "waiting" ? c.due_at : null, due_now: c.status === "waiting" && Date.parse(c.due_at) <= Date.now(),
      task: task ? { owner: task.owner_name, due: task.due } : null };
  }
  return out;
}
function todayRequest(rt, personId, f, action, args, reason) {
  const actor = todayActor(personId), day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return rt.request({ department: "sales", record: { type: "today_finding", id: recordId(personId, f.id), branch: actor.branches.includes("*") ? "all" : actor.branches[0] },
    actor, action, args, reason, eventId: `TODAY-${day}-${recordId(personId, f.id)}-${action}-${JSON.stringify(args)}`,
    evidence: { finding: { id: f.id, title: f.title, detail: f.detail, how: f.how, seen_at: new Date().toISOString() } } });
}
const ruleSays = (p) => (p.status === "blocked" ? `Not allowed: ${p.reason}` : p.status === "pending_review" ? "This needs a manager's approval first; it is waiting in their inbox." : null);
ipcMain.handle("today:followup", async (_e, { personId, finding, days }) => {
  if (!PEOPLE[personId] || !finding?.id || ![1, 3, 7, 14].includes(days)) return { ok: false, error: "That follow-up could not be set." };
  const rt = await todayCases();
  const r = todayRequest(rt, personId, finding, "schedule_recheck", { days }, `${PEOPLE[personId].label} asked Vaani to check this again in ${days} day${days > 1 ? "s" : ""}.`);
  if (!r.ok) return r;
  const p = r.proposal, stop = ruleSays(p);
  log("today follow up", { personId, finding: finding.id, days, mode: p.mode, status: p.status });
  if (stop) return { ok: false, error: stop };
  if (p.status !== "executed") { const x = rt.execute(p.id, todayActor(personId)); if (!x.executed) return { ok: false, error: x.reason || "The follow-up could not be set." }; }
  const c = rt.wait(r.case.id, { on: `recheck:${finding.id}`, reason: "Asked from the Today screen", hours: days * 24, actor: todayActor(personId) });
  return { ok: true, recheck_at: c.due_at, rule: p.reason };
});
ipcMain.handle("today:people", async () => {
  const v = vttAuth(); if (!v) return { connected: false, people: [] };
  try { const { boardPeople } = await import(require("node:url").pathToFileURL(path.join(SRC_DIR, "tasks.js")).href); return { connected: true, people: await boardPeople(v) }; }
  catch (e) { log("today people", e.message); return { connected: true, people: [], error: e.message }; }
});
ipcMain.handle("today:assign", async (_e, { personId, finding, ownerId, ownerName, due, note }) => {
  if (!PEOPLE[personId] || !finding?.id || !ownerId || !/^\d{4}-\d{2}-\d{2}$/.test(due || "")) return { ok: false, error: "Choose who and by when." };
  const v = vttAuth(); if (!v) return { ok: false, error: "Sign in to Voice to Tick under Settings to hand work to a colleague." };
  const rt = await todayCases();
  // The same person and date again is the same task, whatever the note says.
  const open = rt.openFor("sales", "today_finding", [recordId(personId, finding.id)])[recordId(personId, finding.id)];
  if (open && rt.store.all("SELECT payload FROM proposals WHERE case_id = ? AND action = 'create_internal_task' AND status = 'executed'", open.id)
    .some((x) => { const pl = JSON.parse(x.payload); return pl.owner_id === ownerId && pl.due === due; })) return { ok: true, repeated: true, owner: ownerName, due };
  const title = String(finding.title).slice(0, 280), detail = [finding.detail, note && `Note: ${String(note).slice(0, 500)}`, finding.how].filter(Boolean).join("\n");
  const r = todayRequest(rt, personId, finding, "create_internal_task", { title, owner_id: ownerId, owner_name: ownerName, due, detail },
    `${PEOPLE[personId].label} handed this to ${ownerName} from the Today screen.`);
  if (!r.ok) return r;
  const p = r.proposal, stop = ruleSays(p);
  log("today assign", { personId, finding: finding.id, mode: p.mode, status: p.status, repeated: !!r.repeated });
  if (stop) return { ok: false, error: stop };
  if (p.status === "executed") return { ok: true, repeated: true, owner: ownerName, due };
  // The task is made in Voice to Tick first (it ignores a repeat of the same task), then the case keeps its reference.
  let made;
  try { const { pushTask } = await import(require("node:url").pathToFileURL(path.join(SRC_DIR, "tasks.js")).href); made = await pushTask(v, { id: personId, label: PEOPLE[personId].label }, { title, owner_id: ownerId, due, detail }); }
  catch (e) { rt.store.run("UPDATE proposals SET status = 'failed', reason = ? WHERE id = ?", e.message, p.id); rt.store.note(r.case.id, new Date().toISOString(), "executor", "failed", { proposal: p.id, error: e.message }); return { ok: false, error: e.message }; }
  const x = rt.execute(p.id, todayActor(personId), { done: { ref: made.task_id } });
  return x.executed ? { ok: true, owner: made.owner, due } : { ok: false, error: x.reason };
});

// ---------- pinned tiles: each person's own home wall, kept on this Mac ----------
const pinFile = (personId) => path.join(CO_DIR, `pins-${String(personId).replace(/[^a-z0-9-]/gi, "")}.json`);
const readPins = (personId) => { try { return JSON.parse(fs.readFileSync(pinFile(personId), "utf8")); } catch { return []; } };
ipcMain.handle("pins:list", (_e, personId) => readPins(personId));
ipcMain.handle("pins:save", (_e, personId, pin) => {
  const pins = readPins(personId).filter((p) => p.id !== pin.id);
  pins.unshift(pin);
  fs.writeFileSync(pinFile(personId), JSON.stringify(pins.slice(0, 12)));
  log("pin saved", { personId, question: pin.question });
  return true;
});
ipcMain.handle("pins:remove", (_e, personId, id) => {
  fs.writeFileSync(pinFile(personId), JSON.stringify(readPins(personId).filter((p) => p.id !== id)));
  return true;
});

// ---------- share: copy a picture of the answer and its summary; the person sends it themselves ----------
ipcMain.handle("share", async (e, { text, rect, openTeams }) => {
  const area = rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } : undefined;
  const img = await e.sender.capturePage(area);
  clipboard.write({ text, image: img });
  log("shared to clipboard", { openTeams: !!openTeams });
  if (openTeams) shell.openExternal("msteams://teams.microsoft.com/l/chat/0/0").catch(() => shell.openExternal("https://teams.microsoft.com"));
  return true;
});

// ---------- the brain ----------
// The rules live in one shared file (brain/rules.cjs) so the app, the controller and the scoring use the same text.
const { rules } = require(path.join(path.dirname(CFG.server), "../brain/rules.cjs"));

// ---------- the fast lane: everyday questions answered from the morning copy in well under a second ----------
// ../src/fast.js runs the same certified tools without the language model, for the questions it fully understands
// ("how is revenue this year?", "only the South", "how will this month end?"); everything else goes to the brain.
// The brain is told what the fast lane answered, so "why?" afterwards still makes sense.
let fastProc = null, fastSeq = 0;
const fastWait = new Map(), fastLast = new Map(), fastNotes = new Map();
function startFast() {
  if (fastProc) return fastProc;
  fastProc = spawn(CFG.node, [path.join(path.dirname(CFG.server), "fast.js"), "--serve"], { env: { ...process.env, VAANI_COMPANY: PACK.id, VAANI_LOCAL_ONLY: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  readline.createInterface({ input: fastProc.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } const w = fastWait.get(m.id); if (w) { fastWait.delete(m.id); w(m); } });
  fastProc.stderr.on("data", (d) => log("fast lane", String(d).slice(0, 300)));
  fastProc.on("close", () => { fastProc = null; for (const w of fastWait.values()) w({ miss: "stopped" }); fastWait.clear(); });
  return fastProc;
}
function fastAsk(person, question, lang) {
  if (process.env.VAANI_NOFAST) return Promise.resolve({ miss: "off" });
  const id = ++fastSeq, own = person.key === "owner" ? null : person.tools || CERTIFIED;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { fastWait.delete(id); resolve({ miss: "slow" }); }, 2500);
    fastWait.set(id, (m) => { clearTimeout(timer); resolve(m); });
    try { startFast().stdin.write(JSON.stringify({ id, key: person.key, question, lang, last: fastLast.get(person.key) || null, allowed: own }) + "\n"); }
    catch { fastWait.delete(id); clearTimeout(timer); resolve({ miss: "error" }); }
  });
}
// What the brain answered, in the fast lane's terms, so a short follow-up to it ("only the South") can be fast too.
function lastFromTools(tools) {
  const t = (tools || []).find((x) => ["sales_summary", "why_did_it_move", "month_end_forecast", "branch_rank", "target_progress", "budget_vs_actual", "sales_trend"].includes(x.name));
  if (!t || (tools || []).some((x) => ["customer_history", "top_list", "lost_customers"].includes(x.name))) return null;
  const a = t.input || {}, filters = {};
  for (const k of ["branch", "region", "channel"]) if (a[k]) filters[k] = a[k];
  const intent = { sales_summary: "summary", why_did_it_move: "summary", month_end_forecast: "forecast", branch_rank: "rank", target_progress: "target", budget_vs_actual: "budget", sales_trend: "trend" }[t.name];
  return { intent, filters, period: ["DAY", "FY"].includes(a.period) ? "MTD" : a.period || (intent === "budget" || intent === "trend" ? "YTD" : "MTD"), measure: a.measure || "revenue" };
}
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST) app.whenReady().then(() => startFast());
app.on("before-quit", () => { try { fastProc?.kill("SIGTERM"); } catch {} });

// ---------- the tidy-up step: messy speech turned into one clean question by a small, quick model ----------
// People pause, mix Hindi and English, mumble and restart. When the fast lane does not recognise what was heard, a
// small model (in its own warm session, no tools, no data) rewrites it into one clean question, using both
// listeners' versions and any unfinished earlier words. The fast lane then tries the clean question. It runs at the
// same time as the brain, never instead of it, so a question it cannot help with is no slower than before.
// The demo task board (Settings: demoBoard), with the made-up organisation; demo emails only to demoMailTo.
const demoEnv = () => { const s = readSettings(); return s.demoBoard ? { VAANI_TASKS: "demo", VAANI_DEMO_MAILTO: s.demoMailTo || "" } : {}; };
function lateCheckNow() {
  if (!readSettings().demoBoard) return;
  const p = spawn(CFG.node, [path.join(path.dirname(CFG.server), "../scripts/late-check.js")], { env: { ...process.env, VAANI_COMPANY: PACK.id, ...demoEnv() } });
  let out = ""; p.stdout.on("data", (d) => { out += d; }); p.on("close", () => log("late check", out.trim()));
}
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST) app.whenReady().then(() => { setTimeout(lateCheckNow, 30000); setInterval(lateCheckNow, 3 * 3600 * 1000).unref?.(); });

const TIDY_RULES = `You turn what a person said to a business voice assistant into one clean English question. The words come from speech recognition and may be broken, mixed Hindi and English, in Hindi script, or Hindi written in English letters. Keep every detail they gave (place, branch, region, channel, customer, product, person, period, measure) and add nothing. If two versions of the words are given, use both to work out what was said. If earlier words are given and the new words finish that sentence, join them; if the new words are a new question, use only the new words. Use plain words where they fit: revenue, sales, pieces, target, budget, this month, this quarter, this year, last 7 days, last N months, yesterday, branch, region, channel. Each message is independent of earlier ones. Reply with only the question.`;
class Tidy {
  constructor() { this.turns = 0; this.start(); }
  start() {
    this.dead = false; this.wait = null; this.turns = 0;
    this.proc = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", CFG.tidyModel || "haiku",
      "--system-prompt", TIDY_RULES, "--disallowedTools", BUILTINS_OFF, "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"],
      { cwd: app.getPath("temp"), env: claudeEnv(), stdio: ["pipe", "pipe", "pipe"] });
    readline.createInterface({ input: this.proc.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.type === "result" && this.wait) { const w = this.wait; this.wait = null; w(m.is_error ? null : String(m.result || "").trim()); } });
    this.proc.stderr.on("data", () => {});
    this.proc.on("close", () => { this.dead = true; if (this.wait) { const w = this.wait; this.wait = null; w(null); } });
    this.busy = this.send("Words: hello", 20000); // warm-up
  }
  send(text, ms = 8000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (this.wait) { this.wait = null; resolve(null); } }, ms);
      this.wait = (r) => { clearTimeout(timer); resolve(r); };
      try { this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n"); } catch { this.wait = null; clearTimeout(timer); resolve(null); }
    });
  }
  /** One clean question, or null. Its session is renewed every 20 questions so it stays small and quick. */
  async clean(words, alt, prev) {
    if (this.dead || this.turns >= 20) { try { this.proc.kill(); } catch {} this.start(); }
    await this.busy; this.turns++;
    const msg = [prev ? `Earlier words: ${prev}` : "", `Words: ${words}`, alt && alt.trim().toLowerCase() !== words.trim().toLowerCase() ? `Other version: ${alt}` : ""].filter(Boolean).join("\n");
    this.busy = this.send(msg);
    const r = await this.busy;
    return r && r.length < 300 && !/[{}]/.test(r) ? r.replace(/^["']|["']$/g, "") : null;
  }
  stop() { this.dead = true; try { this.proc.kill(); } catch {} }
}
// ---------- the conversation lane: Vaani talks things through like a person ----------
// Anything that is not a question for fresh business figures (advice, opinions, preparing for a review, explaining,
// small talk beyond a greeting) goes to a warm session of a thoughtful model that knows the business, today's key
// numbers, the Today items and the conversation so far. It streams: the first sentence is spoken as soon as it is
// written. When an answer needs figures it does not have, it says ROUTE:DATA and the question goes to the brain.
const CHAT_RULES = (person) => {
  let memory = ""; try { memory = fs.readFileSync(PACK.file("business-context.md"), "utf8"); } catch {}
  return `You are Vaani, the voice colleague of ${PACK.company.name} (${PACK.company.description || "a company"}), talking by voice with ${person.label} (${person.scope}).
Talk like a sharp, warm, experienced colleague who thinks: work out what they really need, give your view and the reason behind it, and ask one short question back when it helps. Remember everything said in this conversation.
Spoken replies, heard not read: 2 or 3 short sentences, 45 words at most, one idea per sentence. When there is more to say, give the most important point and offer the rest ("there are two more, shall I go on?"). At most one question back, at the end. Speak natural Indian English (or Hindi as they speak it), contractions, no lists, no markdown, no emojis, no greetings unless greeted.
Memory: "Remembered from earlier days" lines are what this person told you before; use them naturally when they matter (never recite them all). When they tell you something worth keeping beyond today (a plan with a date, how they like answers, what they look after, a colleague they work with), end your reply with one extra line: REMEMBER: <the fact in a few words, third person, with the date as YYYY-MM-DD if it has one>. When they ask you to forget something, end with FORGET: <words naming it>, or FORGET: ALL for everything. These lines are never spoken. Never keep figures, passwords or private matters. If asked what you remember, say it briefly.
Numbers: use only the figures in the [Context] lines or said earlier in this conversation, rounded for the ear; never invent, estimate or recall a figure from elsewhere.
Never call yourself Vaani, a system, an assistant or AI, and never say "data", "track", "tool" or "in my system": you are a colleague talking. No report words (year over year, quartile, SKU). No "Great question", no apologies.
When something isn't with you, lead with what you do know and mention in passing, in everyday words, who will know ("accounts will know who's overdue"); never a sentence about what you can or can't see, check or pull up, and never end on an offer.
You can't see payments or credit, pending orders or deliveries, depot or dealer stock, schemes, incentives, visit notes, complaints by dealer, competitors or margins: when a question needs these, reply ROUTE:DATA with the full question (the data side names what is missing and pulls the nearest thing at once).
Answer yourself whenever a useful spoken reply can come from what you know and the [Context] lines: advice, preparing for a meeting or review, opinions, risks, plans, how to say something, explanations, ideas, small talk. Use the figures you have; where more would help, name the one or two you can pull next ("want me to pull the branch-wise numbers?").
Always ROUTE:DATA (never answer yourself, never say you lack their order history, never ask "shall I pull") when the question is about this person's own dealers or a named dealer (what to pitch, order, bundle or say there, who to visit or prioritise, A/B/C dealers, at-risk dealers), their products or categories, their target or month-end push, or a weekly review: their own figures make that answer.
Reply with ROUTE:DATA followed by the full question for the numbers side, standing on its own (for example "ROUTE:DATA Why did Moonstone dealer orders drop 40% this month?"), and nothing else, only when the person directly asks for a figure, list or breakdown you do not have (a number, branch, customer, product, period or comparison, or why something moved), or asks to create, assign, update or check tasks, meetings or actions, or says yes to figures you offered to pull.
What you know about the company (use it to explain, never as figures):
${memory}`;
};
const OPINION = /\b(think|feel|honestly|opinion|should (i|we)|prepare|preparing|advice|advise|suggest|recommend|how (do|should|can|would) (i|we)|what if|explain|mean by|meaning|worried|worry|risk|risks|idea|ideas|help me|plan|strategy|tell (him|her|them)|say to|put (it|that|this)|doing well|good or bad|is that (good|bad|ok|okay|normal)|biggest|priority|focus)\b|सोच|सलाह|तैयारी|क्या करूँ|क्या करें|ज़रूरी|अच्छा है या/i;
// Questions the conversation lane would only hand over (they need the person's own figures, or something to say is
// missing alongside the nearest figures): straight to the data side, saving the hand-over (about 4 seconds).
const STRAIGHT_TO_DATA = /\b(incentives?|schemes?|payments?|outstanding|overdue|collections?|credit|stock|dispatch\w*|deliver(y|ies|ed)|complaints?|competitors?|margins?|pitch|bundle|combo|snapshot|weekly review|my target|target|at risk|win back|which dealers?|my dealers?|top \d+|bottom \d+|order today|what should \w+ order)\b|इंसेंटिव|स्कीम|पेमेंट|स्टॉक|टारगेट/i;
const looksLikeData = (q) => !OPINION.test(String(q || "").split("\n[")[0]) && looksLikeData0(q);
const looksLikeData0 = (q) => /\b(revenue|sales|sale|sold|selling|pieces|units|quantity|target|budget|forecast|growth|grew|grow|decline|drop|dropped|fell|down|up by|branch|branches|region|south|north|east|west|channel|dealers?|customers?|products?|stock|inventory|orders?|tasks?|assign|owner|due|done|finished|meeting|actions?|minutes|month|quarter|year|week|yesterday|today|crore|lakh|percent|number|figures?|kpi|trend|compare|versus|vs|why|how much|how many|kitna|kitne|kitni|bikri|mahine|saal|hafte|chennai|bangalore|hyderabad|mumbai|pune|delhi|jaipur|calcutta|kolkata|ard|psk|e-?comm|flipkart|amazon)\b|\d/i.test(String(q || "").split("\n[")[0]);
class Chat {
  constructor(personId) { this.personId = personId; this.person = PEOPLE[personId]; this.start(); }
  start() {
    this.dead = false; this.cur = null; this.turns = 0;
    this.proc = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--model", CFG.chatModel || CFG.model || "sonnet",
      "--system-prompt", CHAT_RULES(this.person), "--disallowedTools", BUILTINS_OFF, "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"],
      { cwd: app.getPath("temp"), env: claudeEnv(), stdio: ["pipe", "pipe", "pipe"] });
    readline.createInterface({ input: this.proc.stdout }).on("line", (l) => this.onLine(l));
    this.proc.stderr.on("data", () => {});
    this.proc.on("close", () => { this.dead = true; if (this.cur) { const c = this.cur; this.cur = null; c.done({ error: "stopped" }); } });
    this.ready = this.send("Reply with only: ready", () => {});
  }
  onLine(l) {
    let m; try { m = JSON.parse(l); } catch { return; }
    const c = this.cur; if (!c) return;
    if (m.type === "stream_event" && m.event?.delta?.type === "text_delta") {
      c.text += m.event.delta.text;
      if (c.route == null && c.text.trim().length >= 8) c.route = /^\s*ROUTE\s*:?\s*DATA/i.test(c.text) ? "data" : "chat";
      // Speak each sentence as soon as it is written: the first, then the rest one by one.
      if (c.route === "chat") for (;;) {
        const t = c.text.trimStart().slice(c.upto), m = t.match(/^\s*([\s\S]*?[.!?।])(?=\s)/);
        if (!m || m[1].trim().length < (c.upto ? 2 : 15)) break;
        if (/^(REMEMBER|FORGET)\s*:/i.test(m[1].trim()) || /ROUTE\s*:?\s*DATA/i.test(m[1])) break; // memory and routing lines are never spoken
        c.onFirst(m[1].trim(), c.upto ? "rest" : "first"); c.upto += m[0].length;
      }
    }
    if (m.type === "result") { const c2 = this.cur; this.cur = null; c2.done(c2.cancelled ? { error: "cancelled" } : { text: String(m.result || c2.text).trim(), error: m.is_error ? String(m.result) : null }); }
  }
  send(text, onFirst) {
    return new Promise((done) => {
      this.cur = { text: "", route: null, upto: 0, onFirst, done, t0: Date.now() };
      try { this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n"); } catch { this.cur = null; done({ error: "stopped" }); }
    });
  }
  async reply(text, onFirst) {
    if (this.dead || this.turns >= 40) { try { this.proc.kill(); } catch {} this.start(); }
    const up = await Promise.race([this.ready.then(() => true), new Promise((ok) => setTimeout(() => ok(false), 10000))]);
    if (!up) { log("chat slow to start"); this.dead = true; try { this.proc.kill(); } catch {} return { error: "slow start" }; } // a stuck start: never keep the person waiting
    this.turns++;
    const sent = this.send(text, onFirst), mine = this.cur; let timer;
    const r = await Promise.race([sent, new Promise((ok) => { timer = setTimeout(() => { if (this.cur === mine && !mine.text) { this.cur = null; this.dead = true; try { this.proc.kill(); } catch {} ok({ error: "slow" }); } }, 15000); })]);
    clearTimeout(timer);
    if (r.error) return { error: r.error };
    const ro = r.text.match(/ROUTE\s*:?\s*DATA\s*:?\s*([\s\S]*)$/i); // anywhere: a sentence may come before it
    const memo = r.text.split("\n").map((l) => l.trim()).filter((l) => /^(REMEMBER|FORGET)\s*:/i.test(l));
    if (memo.length) { memApply(this.personId, memo); r.text = r.text.split("\n").filter((l) => !/^\s*(REMEMBER|FORGET)\s*:/i.test(l)).join("\n"); }
    return ro ? { route: "data", ask: ro[1].trim().length > 8 ? ro[1].trim() : null } : { text: r.text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim() };
  }
  interrupt() {
    if (!this.cur) return false;
    this.cur.cancelled = true;
    try { this.proc.stdin.write(JSON.stringify({ type: "control_request", request_id: `stop-${Date.now()}`, request: { subtype: "interrupt" } }) + "\n"); } catch {}
    return true;
  }
  stop() { this.dead = true; try { this.proc.kill(); } catch {} }
}
const chats = new Map();
function chatFor(personId) {
  if (process.env.VAANI_NOCHAT || process.env.VAANI_UITEST || process.env.VAANI_SELFTEST || !PEOPLE[personId]) return null;
  for (const [id, c] of chats) if (id !== personId) { c.stop(); chats.delete(id); }
  let c = chats.get(personId); if (!c || c.dead) { c = new Chat(personId); chats.set(personId, c); }
  return c;
}
app.on("before-quit", () => { for (const c of chats.values()) c.stop(); });
// ---------- what Vaani remembers about a person across days (this Mac only: data/companies/<id>/memory/) ----------
// Plans with a date, how they like answers, what they look after. Written when the person shares something worth
// keeping (the conversation lane marks it), removed when they say "forget that" / "forget everything". No figures.
const memFile = (personId) => PACK.data(path.join("memory", `${String(personId).replace(/[^a-z0-9-]/gi, "_")}.json`));
function memLoad(personId) { try { return JSON.parse(fs.readFileSync(memFile(personId), "utf8")); } catch { return []; } }
function memSave(personId, list) {
  const f = memFile(personId); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".tmp", JSON.stringify(list, null, 1)); fs.renameSync(f + ".tmp", f);
}
function memApply(personId, lines) {
  let list = memLoad(personId), changed = false;
  for (const l of lines) {
    const m = l.match(/^(REMEMBER|FORGET)\s*:\s*(.+)$/i); if (!m) continue;
    const what = m[2].trim().replace(/\s+/g, " ").slice(0, 200);
    if (/^remember$/i.test(m[1])) { if (!list.some((x) => x.text.toLowerCase() === what.toLowerCase())) { list.push({ text: what, saved: new Date().toISOString().slice(0, 10) }); changed = true; } }
    else if (/^all$/i.test(what)) { changed = list.length > 0; list = []; }
    else { const words = what.toLowerCase().split(/\W+/).filter((w) => w.length > 2); const keep = list.filter((x) => words.filter((w) => x.text.toLowerCase().includes(w)).length < Math.max(1, Math.ceil(words.length / 2))); changed = keep.length !== list.length; list = keep; }
  }
  if (changed) { memSave(personId, list.slice(-60)); log("memory", { person: personId, items: list.length }); }
}
// What goes into a conversation: the latest items, without plans whose date is more than 3 days past.
function memLines(personId) {
  const today = new Date().toISOString().slice(0, 10), old = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  return memLoad(personId).filter((x) => { const d = x.text.match(/\b(20\d\d-\d\d-\d\d)\b/); return !d || d[1] >= old; }).slice(-15).map((x) => x.text);
}

// When the person cuts Vaani off, what they heard and what they did not (main.js, duplex); used once, by the next question.
const cutOff = new Map();
function takeCutOff(personId) {
  const c = cutOff.get(personId); cutOff.delete(personId);
  if (!c || Date.now() - c.at > 120000) return "";
  return `[You were cut off while speaking. The person heard${c.heard ? `: "${c.heard}"` : " nothing of your last answer"}. They did NOT hear: "${c.missed}". Do not assume they know it; repeat any of it only if it is needed for this question.] `;
}
// What was said lately (questions and Vaani's spoken answers, from every lane), so the conversation hangs together.
const convo = new Map();
function remember(personId, q, a) { if (!a) return; const l = convo.get(personId) || []; l.push(`"${String(q).split("\n[")[0].slice(0, 160)}" → ${String(a).slice(0, 240)}`); convo.set(personId, l.slice(-6)); }
// Today's key figures for the conversation lane, from the fast lane (local, instant), once a day per person.
const snapshots = new Map();
async function snapshot(person) {
  const day = new Date().toDateString(), k = `${person.key}|${day}`; if (snapshots.has(k)) return snapshots.get(k);
  const out = [];
  for (const q of ["How is revenue this month?", "How is revenue this year?"]) { const r = await fastAsk(person, q, "en-IN"); if (r.spec) out.push(r.spec.headline); }
  const s = out.join("; "); snapshots.set(k, s); return s;
}

let tidy = null;
const tidyModel = () => (process.env.VAANI_NOTIDY || process.env.VAANI_UITEST || process.env.VAANI_SELFTEST ? null : (tidy ||= new Tidy()));
app.on("before-quit", () => tidy?.stop());
// Questions that went the slow way, were joined after a pause, or were rewritten: kept so they can be reviewed and
// added to the tests (scripts/review-misses.js). Stays on this computer.
const MISSES = path.join(CO_DIR, "misses.jsonl");
function noteMiss(entry) { try { fs.mkdirSync(CO_DIR, { recursive: true }); fs.appendFileSync(MISSES, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); } catch {} }

let asking = null;
// Stop the answer being worked on (the person asked something else): the warm sessions are interrupted, not
// restarted, so they answer the next question at once and still remember the conversation.
ipcMain.handle("ask:cancel", () => {
  if (asking) asking.kill("SIGTERM");
  const t = Date.now(), b = brains.get(currentPerson), c = chats.get(currentPerson);
  const stopped = [b && (b.interrupt ? b.interrupt() : (b.cancel(), true)), c?.interrupt()].filter(Boolean).length;
  log("ask interrupted", { stopped, ms: Date.now() - t });
  return true;
});
// The reply follows the language of the question, whatever the setting: Hindi script, or Hindi in English letters
// ("south mein is mahine kitna revenue hua"), gets natural spoken Hindi that keeps everyday English business words;
// a question in English gets English.
const HINGLISH = /\b(mein|ka|ki|ke|hai|hain|kya|kaisa|kaise|kitna|kitni|kitne|pichle|batao|bataiye|dikhao|aur|sirf|kyon|kyun|mahine|saal|hafte|hua|hui|raha|rahi|chal|kal|abhi|bhai|yaar|accha|acha|theek|matlab|kaun)\b/gi;
function replyLang(question, lang) {
  const q = String(question || "").split("\n[")[0];
  if (/[\u0900-\u097F]/.test(q)) return { lang: "hi-IN", mixed: false };
  if ((q.match(HINGLISH) || []).length >= 2) return { lang: "hi-IN", mixed: true };
  if (lang === "hi-IN" && /[a-z]{3,}/i.test(q)) return { lang: "en-IN", mixed: false };
  return { lang, mixed: false };
}
ipcMain.handle("ask", async (e, { personId, question, history, lang, fresh, alt, prev, ctx, newConversation }) => {
  const progress = (msg) => { if (!e.sender.isDestroyed()) e.sender.send("ask:progress", msg); };
  // A new conversation (used by the test runs, so each question is answered on its own): forget this one.
  if (newConversation) { brains.get(personId)?.stop(); brains.delete(personId); chats.get(personId)?.stop(); chats.delete(personId); convo.delete(personId); fastNotes.delete(personId); if (PEOPLE[personId]) fastLast.delete(PEOPLE[personId].key); }
  // Pin refreshes ask "fresh", outside the conversation; everything else goes to the warm session.
  if (fresh || process.env.VAANI_COLD) return runAsk(personId, question, history, lang, progress);
  const person = PEOPLE[personId];
  const t0 = Date.now(), ready = !prev && await preparedBrief(personId, question, lang);
  if (ready) {
    log("ask brief prepared", { person: personId, waited: Date.now() - t0 });
    const notes = fastNotes.get(personId) || []; notes.push(`the morning brief → ${ready.spec.say || ready.spec.headline}`); fastNotes.set(personId, notes.slice(-3));
    if (person) { const l = lastFromTools(ready.tools); if (l) fastLast.set(person.key, l); }
    return { ...ready, ms: Date.now() - t0 };
  }
  const said = replyLang(prev ? `${prev} ${question}` : question, lang);
  lang = said.lang;
  const cutNote = takeCutOff(personId); // used by the lanes that think; the fast lane needs no reminder
  const fastDone = (quick, asked, how) => {
    log("ask fast", { person: personId, lang, question: asked, ms: Date.now() - t0, intent: quick.intent?.intent, how });
    fastLast.set(person.key, quick.intent);
    const notes = fastNotes.get(personId) || []; notes.push(`"${asked}" → ${quick.spec.headline}`); fastNotes.set(personId, notes.slice(-3));
    remember(personId, asked, quick.spec.say);
    return { spec: quick.spec, receipts: quick.receipts, tools: quick.tools, ms: Date.now() - t0, fast: true, understood: how === "tidied" ? asked : undefined, reply_lang: lang };
  };
  // 1. The fast lane on the words as heard (not when they may finish an earlier, unfinished sentence).
  const quick = person && !prev ? await fastAsk(person, question, lang) : { miss: prev ? "continuation" : "no person" };
  if (quick.spec) return fastDone(quick, question, "heard");
  log("fast lane passed", { reason: quick.miss, error: quick.error });
  // 2. The brain and the tidy-up step start together; the tidy-up may make it a fast-lane question after all.
  // 2a. A conversation rather than a request for figures: the conversation lane answers, thinking and streaming.
  const chat = !prev && person && !looksLikeData(question) && !STRAIGHT_TO_DATA.test(String(question).split("\n[")[0]) ? chatFor(personId) : null;
  if (chat) {
    progress({ stage: "route", lane: "chat" });
    const today = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
    const mem = memLines(personId);
    const said2 = [await snapshot(person).catch(() => ""), mem.length ? `Remembered from earlier days: ${mem.join("; ")}` : "", ctx ? `Today screen: ${ctx}` : "", convo.get(personId)?.length ? `Said lately: ${convo.get(personId).join("; ")}` : ""].filter(Boolean).join(". ");
    const tongue = said.lang === "hi-IN" ? (said.mixed ? " [Reply in Hindi as people speak it at work, Devanagari, keeping everyday English business words]" : " [Reply in Hindi, Devanagari]") : "";
    const turn = `${cutNote}[Context, ${today}: ${said2 || "no figures loaded"}]${tongue} ${question}`, onPart = (text, part) => progress({ stage: "say", part, text: earText(text), ms: Date.now() - t0 });
    let r = await chat.reply(turn, onPart);
    if (r.error === "cancelled") return { cancelled: true };
    if (r.error && r.error !== "slow start") { log("chat retry", { error: r.error }); r = await chatFor(personId).reply(turn, onPart); } // slow start: the data side (already warm) answers instead // a stuck or closed session: once more on a fresh one
    log("chat", { person: personId, question: question.slice(0, 120), route: r.route || (r.error ? "error" : "chat"), ms: Date.now() - t0, text: (r.text || "").slice(0, 160) });
    if (r.route === "data" && r.ask) { log("chat handed over", { asked: r.ask }); question = r.ask; }
    if (r.text) {
      remember(personId, question, r.text);
      const first = r.text.split(/(?<=[.!?।])\s/)[0];
      return { spec: { say: r.text, headline: first, tiles: null, chart: null, table: null, why: null, next_step: null, followups: [] }, receipts: [], tools: [], ms: Date.now() - t0, chat: true };
    }
  }
  const notes = fastNotes.get(personId); fastNotes.delete(personId);
  const memB = memLines(personId);
  const heard = [cutNote.trim(), memB.length ? `[Remembered about this person from earlier days (use only if relevant): ${memB.slice(-6).join("; ")}]` : "", prev ? `[The person paused and then went on. Earlier words: "${prev}". Treat the new words as the end of that sentence if they finish it, otherwise as a new question.]` : "",
    alt && alt.trim().toLowerCase() !== question.trim().toLowerCase() ? `[Speech heard it two ways; the other version was: "${alt}"]` : ""].filter(Boolean).join(" ");
  const asked = `${notes?.length ? `[Context only, already shown to the person just before this question: ${notes.join("; ")}.] ` : ""}${heard ? heard + " " : ""}${notes?.length || heard ? "[Reply with the usual single JSON object.] " : ""}${question}`;
  let winner = null;
  const gated = (msg) => { if (winner === "fast") return; if (msg.stage === "say") winner = "brain"; progress(msg); };
  const brainRun = warmFor(personId).ask(asked, said.mixed ? "hi-mix" : lang, gated).then((res) => ({ res }));
  const tidyRun = (async () => {
    const tm = person && lang !== undefined ? tidyModel() : null; if (!tm) return null;
    const t1 = Date.now(), clean = await tm.clean(question, alt, prev);
    log("tidy", { heard: question, alt, prev, clean, ms: Date.now() - t1 });
    if (!clean || winner) return null;
    const q2 = await fastAsk(person, clean, lang === "hi-IN" ? "hi-IN" : lang);
    if (!q2.spec || winner) { log("tidy not used", { reason: q2.miss || `the brain was already answering` }); return null; }
    return { quick: q2, clean };
  })().catch(() => null);
  const first = await Promise.race([brainRun, tidyRun.then((t) => t || brainRun)]);
  if (first.quick) {
    winner = "fast";
    noteMiss({ kind: "tidied", person: personId, heard: question, alt, prev, clean: first.clean });
    brainRun.then(({ res }) => log("brain answer not needed", { ms: res?.ms }));
    return fastDone(first.quick, first.clean, "tidied");
  }
  winner = winner || "brain";
  const res = first.res;
  noteMiss({ kind: prev ? "joined" : "slow", person: personId, heard: question, alt, prev, ms: res?.ms, ok: !res?.error });
  if (res?.spec) res.spec = missingNote(res.spec, question);
  if (person && res && !res.error) { const l = lastFromTools(res.tools); if (l) fastLast.set(person.key, l); else fastLast.delete(person.key); remember(personId, question, res.spec?.say); }
  return res;
});
// A question about something the sales figures don't hold (payments, schemes, rivals, stock...) must hear that plainly,
// or the nearest thing given instead (quiet dealers) sounds like the answer. If the reply forgot to say so, one short
// line is added at the end; it is spoken after the rest.
const MISSING_TOPICS = [
  [/overdue|outstanding|payment|credit (?:limit|utili)|ageing|aging/i, "the payment figures", "accounts"],
  [/\bschemes?\b|incentive/i, "the scheme terms", "your ASM's circular"],
  [/competitor|hawkins|butterfly|pigeon|bajaj|preethi|\brival|e-?commerce|amazon|flipkart|online price/i, "rival or online prices", "your ASM usually hears first"],
  [/complaint|service (?:issue|ticket|request)|return or damage|damage rate/i, "complaint records", "the service team"],
  [/sell-?out|stock level|stock-?outs?|inventory|ideal stock|depot stock|warehouse/i, "stock figures", "the depot"],
  [/pending orders?|dispatch|delivery time|order-to-delivery/i, "dispatch status", "logistics"],
  [/visit notes|last visit|relationship with me|call report|conversion rates? from visit/i, "visit notes", ""],
  [/customers \(by profile|end customers?|shoppers?\b/i, "shopper details", ""],
  [/xclusive|premium partner/i, "the partner programme rules", "your ASM"],
];
function missingNote(spec, question) {
  const q = String(question || "").split("\n[")[0].replace(/^\[[^\]]*\]\s*/g, "");
  const say = String(spec.say || ""); if (!say || /[\u0900-\u097F]/.test(say)) return spec;
  if (/don't have|do not have|haven't got|isn't something|aren't something|not in (?:the|my) |\baccounts\b|\bASM\b|\bdepot\b|logistics|circular|service team/i.test(say)) return spec;
  const hit = MISSING_TOPICS.find(([re]) => re.test(q)); if (!hit) return spec;
  log("missing note added", { topic: hit[1] });
  return { ...spec, say: `${say.replace(/\s*$/, "")} I don't have ${hit[1]} myself${hit[2] ? `; ${hit[2]}${/first$/.test(hit[2]) ? "" : " will"}` : ""}.` };
}
let currentPerson = null; // who is signed in on the screen
ipcMain.handle("brain:warm", (_e, personId) => { currentPerson = personId; warmFor(personId); tidyModel(); chatFor(personId); speakerAsk({ cmd: "warm" }, 30000).then((r) => log("speaker warm", r)); return true; }); // the tidy-up model warms up too
// The morning brief is the most asked question and takes the brain about twenty seconds, so it is prepared quietly
// in its own session when the person signs in (once per person, language and day of data) and is ready on tap.
const briefs = new Map();
const briefKey = (personId, question, lang, asOf) => `${personId}|${lang}|${asOf}|${question}`;
ipcMain.handle("brief:prepare", async (_e, { personId, question, lang }) => {
  if (process.env.VAANI_UITEST || process.env.VAANI_SELFTEST || !PEOPLE[personId]) return false;
  const i = await localInfo(); if (!i.exists) return false;
  const k = briefKey(personId, question, lang, i.data_as_of);
  if (!briefs.has(k)) {
    const t0 = Date.now();
    briefs.set(k, runAsk(personId, question, [], lang, () => {}).then((r) => { log("brief ready", { person: personId, ms: Date.now() - t0, ok: !r.error }); if (r.error) briefs.delete(k); return r; }));
  }
  return true;
});
async function preparedBrief(personId, question, lang) {
  const i = await localInfo(); const p = i.exists && briefs.get(briefKey(personId, question, lang, i.data_as_of));
  if (!p) return null;
  const r = await p; return r && r.spec ? r : null;
}

// ---------- the warm brain: one running Claude Code session per signed-in person ----------
// Starting Claude Code, its tools and the key server takes several seconds; doing it once at sign-in
// (with a short warm-up) makes every later question start immediately. The session also remembers the
// conversation, so "only the South" just works.
// USER and LOGNAME let Claude Code find its sign-in in the Mac keychain, however Vaani was opened.
function claudeEnv() {
  const u = os.userInfo().username, v = process.env.VAANI_UITEST ? null : vttAuth(); // screen tests skip the keychain
  return { ...process.env, VAANI_COMPANY: PACK.id, PATH: `${path.dirname(CFG.node)}:${path.dirname(CFG.claude)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: os.homedir(), USER: u, LOGNAME: u,
    // The key server inherits these and uses them for Voice to Tick tasks (never written to a file).
    ...(v ? { VTT_URL: v.url, VTT_TOKEN: v.token } : {}) };
}
function sessionArgs(person, lang) {
  const work = path.join(app.getPath("userData"), "work");
  fs.mkdirSync(work, { recursive: true });
  const mcpFile = path.join(work, `mcp-${person.key}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { prestige: {
    command: CFG.node, args: [CFG.server], env: { VAANI_COMPANY: PACK.id, MSSQL_KEY: person.key, MSSQL_QUERY_TIMEOUT_SECONDS: "180", ...demoEnv() } } } }));
  const own = person.key === "owner" ? [...CERTIFIED, "stock_summary", "stock_cover", "internal_transfers", "service_scorecard", "watchdog"] : null;
  const tools = [...(own || person.tools || CERTIFIED), ...TASK_TOOLS].map((t) => `mcp__prestige__${t}`).join(",");
  return { work, args: ["--system-prompt", rules(person, lang), "--disallowedTools", BUILTINS_OFF, "--mcp-config", mcpFile, "--strict-mcp-config",
    "--allowedTools", tools, "--model", CFG.model, "--effort", CFG.effort || "low", "--no-session-persistence"] };
}
class Brain {
  constructor(personId) {
    this.personId = personId; this.person = PEOPLE[personId];
    this.queue = []; this.current = null; this.dead = false;
    this.start();
  }
  start() {
    const { work, args } = sessionArgs(this.person, null);
    this.proc = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", ...args],
      { cwd: work, env: claudeEnv(), stdio: ["pipe", "pipe", "pipe"] });
    this.stderr = "";
    this.proc.stderr.on("data", (d) => { this.stderr += d; });
    this.proc.on("error", (err) => log("brain spawn error", err.message));
    this.proc.on("close", (code, signal) => {
      log("brain closed", { person: this.personId, code, signal, stderr: this.stderr.slice(-300) });
      this.dead = true;
      const cur = this.current; this.current = null;
      if (cur) cur.resolve(cur.cancelled ? { cancelled: true } : { error: friendly(this.stderr || "The assistant stopped.") });
      for (const q of this.queue.splice(0)) q.resolve({ error: "The assistant restarted. Ask again." });
    });
    readline.createInterface({ input: this.proc.stdout }).on("line", (l) => this.onLine(l));
    log("brain started", { person: this.personId });
    // Warm-up: load the tools now so the first real question does not wait for them.
    this.send("Get ready: load your tools and reply with only {\"say\": \"ready\"}.", null, () => {}, true);
  }
  send(text, lang, progress, warmup = false) {
    return new Promise((resolve) => {
      this.queue.push({ text, lang, progress, resolve, warmup, receipts: [], tools: [], buf: "", said: false, t0: 0 });
      this.pump();
    });
  }
  ask(question, lang, progress) {
    if (this.dead) { brains.delete(this.personId); return warmFor(this.personId).ask(question, lang, progress); }
    log("ask", { person: this.personId, lang, question, warm: true });
    const today = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date());
    const tongue = lang === "hi-mix" ? "Hindi as people speak it at work: Devanagari script, keeping everyday English business words such as revenue, target, branch, dealer and crore" : LANG_NAMES[lang] || "English";
    return this.send(`[Answer in ${tongue}] [Today is ${today}] [Next days: ${nextDays()}] ${question}`, lang, progress);
  }
  pump() {
    if (this.current || !this.queue.length || this.dead) return;
    this.current = this.queue.shift(); this.current.t0 = Date.now();
    this.current.timer = setTimeout(() => { log("brain turn timed out"); this.cancel(); }, 180000);
    this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: this.current.text }] } }) + "\n");
  }
  cancel() { if (this.current) { this.current.cancelled = true; this.proc.kill("SIGTERM"); } }
  /** Stop the answer being written, keep the session and what was said (a control message, not a restart). */
  interrupt() {
    for (const q of this.queue.splice(0)) q.resolve({ cancelled: true });
    if (!this.current || this.current.warmup) return false;
    this.current.cancelled = true;
    try { this.proc.stdin.write(JSON.stringify({ type: "control_request", request_id: `stop-${Date.now()}`, request: { subtype: "interrupt" } }) + "\n"); } catch { this.cancel(); }
    return true;
  }
  stop() { this.dead = true; try { this.proc.kill("SIGTERM"); } catch {} }
  onLine(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    const cur = this.current; if (!cur) return;
    const progress = cur.progress;
    if (m.type === "stream_event") {
      const ev = m.event || {};
      if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use" && ev.content_block.name.startsWith("mcp__prestige__")) progress({ stage: "fetch", tool: ev.content_block.name.replace("mcp__prestige__", "") });
      if (ev.type === "content_block_start" && ev.content_block?.type === "text") { cur.buf = ""; cur.inText = true; }
      // Thinking aloud: a short line of plain text written before or between tool calls ("Let me look at Jaipur's
      // dealer orders.") is spoken at once, so a slow question never meets silence. The answer itself is the JSON.
      if (ev.type === "content_block_stop" && cur.inText) {
        cur.inText = false;
        const line = cur.buf.trim().replace(/\*\*/g, "");
        if (!cur.warmup && line && !line.startsWith("{") && !/"say"\s*:/.test(line) && line.split(/\s+/).length <= 25 && (cur.aloud = (cur.aloud || 0) + 1) <= 3)
          progress({ stage: "aloud", text: line, ms: Date.now() - cur.t0 });
      }
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
        cur.buf += ev.delta.text;
        // Speak while the answer is still being written: its first sentence as soon as that is complete, then the
        // rest of the spoken part when it is complete (the chart and table come after).
        if (!cur.said && !cur.warmup) {
          const mm = cur.buf.match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const str = (raw) => { try { return JSON.parse(`"${raw.replace(/\\$/, "")}"`); } catch { return null; } };
          if (mm) {
            cur.said = true;
            const all = str(mm[1]) || "";
            if (!cur.first) progress({ stage: "say", text: earText(all), ms: Date.now() - cur.t0 });
            else if (all.length > cur.first.length) progress({ stage: "say", part: "rest", text: earText(all.slice(cur.first.length).trim()), ms: Date.now() - cur.t0 });
          } else if (!cur.first) {
            const open = cur.buf.match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)$/);
            const so = open && str(open[1]);
            const end = so ? so.search(/[.!?।](?=\s)/) : -1;
            if (end >= 25 && !MISSING_FIRST.test(so.slice(0, end + 1))) { cur.first = so.slice(0, end + 1); progress({ stage: "say", part: "first", text: earText(cur.first), ms: Date.now() - cur.t0 }); } // an opening about what is missing waits, so it can be moved to the end
          }
        }
      }
      return;
    }
    if (m.type === "assistant") for (const c of m.message?.content || []) {
      if (c.type === "tool_use" && c.name.startsWith("mcp__prestige__")) cur.tools.push({ id: c.id, name: c.name.replace("mcp__prestige__", ""), input: c.input });
    }
    if (m.type === "user") for (const c of m.message?.content || []) {
      if (c.type !== "tool_result") continue;
      const text = Array.isArray(c.content) ? c.content.map((x) => x.text || "").join("") : String(c.content || "");
      const t = cur.tools.find((x) => x.id === c.tool_use_id); if (t) t.result = text.slice(0, 20000); // copy for feedback review
      try { const j = JSON.parse(text); if (j.receipt) { const { rules: _r, ...r } = j.receipt; cur.receipts.push(r); } else if (j.blocked) cur.receipts.push({ tool: "key_check", your_key_hid: j.reason }); } catch {}
      progress({ stage: "draw" });
    }
    if (m.type === "result") {
      clearTimeout(cur.timer); this.current = null;
      const ms = Date.now() - cur.t0;
      log(cur.warmup ? "brain warm" : "ask done", { person: this.personId, ms, ok: !m.is_error, warm: true, text: String(m.result || "").slice(0, 200) });
      if (cur.cancelled) cur.resolve({ cancelled: true });
      else if (m.is_error) cur.resolve({ error: friendly(String(m.result || "")) });
      else {
        const text = String(m.result || "").trim();
        // A plain sentence instead of the usual shape (small talk, a half-heard question) is still an answer: say it.
        const spec = earSay(parseJson(text) || proseSpec(text));
        cur.resolve(spec ? { spec, receipts: cur.receipts, tools: cur.tools.map(({ id, ...t }) => t), ms } : { error: "No answer came back. Ask again.", raw: m.result });
      }
      this.pump();
    }
  }
}
// ---------- the own-model brain: the company's own model (a rented or in-house server, or Ollama on this Mac) ----------
// Same job as Brain, but Vaani's own controller (brain/agent.js) runs the conversation and the tools, and the
// model is whatever server Settings points at. The key server still decides what each person may see.
const BRAIN_DIR = path.join(path.dirname(CFG.server), "../brain");
const ownKey = () => { const s = readSettings().own || {}; if (!s.keyEnc) return ""; try { return safeStorage.decryptString(Buffer.from(s.keyEnc, "base64")); } catch { return ""; } };
const v1 = (u) => { u = String(u || "").trim().replace(/\/+$/, ""); if (u && !/^https?:\/\//i.test(u)) u = "http://" + u; return u && !/\/v1$/.test(u) ? u + "/v1" : u; };
class OwnBrain {
  constructor(personId) {
    this.personId = personId; this.person = PEOPLE[personId]; this.dead = false; this.current = null;
    // VAANI_OWN_URL / VAANI_OWN_MODEL point the timing test at a server without touching saved Settings.
    const own = process.env.VAANI_OWN_URL ? { url: v1(process.env.VAANI_OWN_URL), model: process.env.VAANI_OWN_MODEL } : readSettings().own || {};
    const p = this.person, mine = p.key === "owner" ? [...CERTIFIED, "stock_summary", "stock_cover", "internal_transfers", "service_scorecard", "watchdog"] : null;
    const v = vttAuth();
    this.ready = (async () => {
      const { createAgent } = await import(require("node:url").pathToFileURL(path.join(BRAIN_DIR, "agent.js")).href);
      const { openAiCompatible } = await import(require("node:url").pathToFileURL(path.join(BRAIN_DIR, "providers.js")).href);
      // Qwen 3's "thinking" is switched off: it adds many seconds, and the tools already do the hard work.
      const provider = openAiCompatible({ baseUrl: own.url, model: own.model, apiKey: ownKey() || "none", timeoutMs: 120000, extraBody: { chat_template_kwargs: { enable_thinking: false } } });
      return createAgent({ keyId: p.key, provider, system: rules(p, null), node: CFG.node, allowedTools: [...(mine || p.tools || CERTIFIED), ...TASK_TOOLS],
        env: { VAANI_COMPANY: PACK.id, MSSQL_QUERY_TIMEOUT_SECONDS: "180", ...(v ? { VTT_URL: v.url, VTT_TOKEN: v.token } : {}), ...demoEnv() } });
    })();
    this.ready.catch((e) => { log("own brain failed to start", e.message); this.dead = true; });
    log("own brain started", { person: personId, url: own.url, model: own.model });
  }
  async ask(question, lang, progress) {
    log("ask", { person: this.personId, lang, question, brain: "own" });
    const today = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date());
    let agent; try { agent = await this.ready; } catch { this.dead = true; return { error: "Vaani could not start its own-model brain. Check Settings, or switch back to Claude." }; }
    // A cancel answers straight away; the model's late reply is then ignored.
    const cancelled = new Promise((resolve) => { this.current = { cancel: () => resolve({ cancelled: true }) }; });
    const work = agent.ask(`[Answer in ${LANG_NAMES[lang] || "English"}] [Today is ${today}] ${question}`, { onProgress: progress }).then((r) => {
      log("ask done", { person: this.personId, ms: r.ms, ok: !r.error, brain: "own", text: String(r.text || "").slice(0, 200), error: r.error });
      if (r.error) return { error: /fetch failed|ECONNREFUSED|ENOTFOUND|timeout|aborted/i.test(r.error) ? "Your own model server is not answering. Check it is switched on, or choose Claude in Settings." : /401|403|key/i.test(r.error) ? "Your own model server refused the access key. Check it in Settings." : "Your own model could not answer that. Ask again, or choose Claude in Settings." };
      const receipts = [];
      for (const t of r.trace) { progress({ stage: "draw" }); if (t.receipt) { const { rules: _r, ...x } = t.receipt; receipts.push(x); } }
      const text = String(r.text || "").trim();
      const spec = earSay(parseJson(text) || proseSpec(text));
      return spec ? { spec, receipts, tools: r.trace.map((t) => ({ name: t.name, input: t.args, result: String(t.result || "").slice(0, 4000) })), ms: r.ms } : { error: "No answer came back. Ask again." };
    });
    const out = await Promise.race([work, cancelled]); this.current = null; return out;
  }
  cancel() { if (this.current) this.current.cancel(); }
  stop() { this.dead = true; this.ready.then((a) => a.close()).catch(() => {}); }
}
// The coming two weeks with their weekdays, so due dates such as "Friday" or "next Monday" are never a day off.
function nextDays() {
  const out = [], d = new Date();
  for (let i = 1; i <= 14; i++) { const x = new Date(d.getTime() + i * 86400000); out.push(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(x) + ` = ${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(x)}`); }
  return out.join("; ");
}
const usingOwn = () => { const s = readSettings(); return s.brain === "own" && !!s.own?.url; };

// ---------- department cases: the Finance + Service demo on made-up data, with the manager inbox ----------
// The case runner lives in ../agents (shared with the tests). Cases and the demo's made-up ledger are kept in
// userData, so they survive a restart. The planner uses whichever brain Settings has chosen.
const AGENTS_DIR = path.join(path.dirname(CFG.server), "../agents");
const agentsImport = (f) => import(require("node:url").pathToFileURL(path.join(AGENTS_DIR, f)).href);
const CASE_FILES = () => [path.join(CO_DIR, "cases.sqlite"), path.join(CO_DIR, "finance-service-state.json")];
let casesReady = null;
function cases() {
  if (!casesReady) casesReady = (async () => {
    const [{ createRuntime }, { openStore }, { createSource }] = await Promise.all(["runtime.js", "store.js", "source.js"].map(agentsImport));
    const [db, src] = CASE_FILES();
    return createRuntime({ store: openStore(db), source: createSource(src) });
  })();
  return casesReady;
}
async function casePlanner() {
  const { createPlanner } = await agentsImport("planner.js");
  if (!usingOwn()) return createPlanner({ kind: "claude", claudePath: CFG.claude, env: claudeEnv(), model: CFG.model });
  const { openAiCompatible } = await import(require("node:url").pathToFileURL(path.join(BRAIN_DIR, "providers.js")).href);
  const own = readSettings().own;
  return createPlanner({ kind: "provider", provider: openAiCompatible({ baseUrl: own.url, model: own.model, apiKey: ownKey() || "none", extraBody: { chat_template_kwargs: { enable_thinking: false } } }) });
}
async function caseDemo(rt) { const { createDemo } = await agentsImport("demo.js"); return createDemo({ rt, planner: await casePlanner() }); }
ipcMain.handle("cases:state", async (_e, personId) => {
  const rt = await cases(), me = rt.source.person(personId);
  const list = rt.store.all("SELECT id FROM cases ORDER BY department, id").map((r) => rt.getCase(r.id))
    .map((c) => ({ ...c, last: rt.history(c.id).at(-1) || null }));
  return { label: rt.source.label, now: rt.source.now(), me, people: rt.source.people().filter((p) => p.role !== "sales_executive"),
    demo: (await caseDemo(rt)).state(), cases: list,
    inbox: rt.inbox(personId).map((x) => ({ ...x, history: rt.history(x.case.id) })),
    rules: me?.role === "policy_admin" ? rt.rules() : null, actions: rt.charters.finance.proposed_actions, branches: rt.charters.finance.branches };
});
// ---------- Discovery Mode: learning how a company works, by voice ----------
// The interview lives in ../discovery (shared with its tests); records are kept in the company's own data folder.
const DISC_DIR = path.join(path.dirname(CFG.server), "../discovery");
const discImport = (f) => import(require("node:url").pathToFileURL(path.join(DISC_DIR, f)).href);
let discReady = null, discModel = null, discKpi = null;
function discovery() {
  if (!discReady) discReady = (async () => {
    const [{ openDiscovery }, { createInterview }, { warmClaude, provider }] = await Promise.all(["store.js", "interview.js", "model.js"].map(discImport));
    if (usingOwn()) {
      const { openAiCompatible } = await import(require("node:url").pathToFileURL(path.join(BRAIN_DIR, "providers.js")).href);
      const own = readSettings().own;
      discModel = provider(openAiCompatible({ baseUrl: own.url, model: own.model, apiKey: ownKey() || "none", extraBody: { chat_template_kwargs: { enable_thinking: false } } }));
    } else discModel = warmClaude({ claudePath: CFG.claude, env: claudeEnv(), model: CFG.model, log });
    const store = openDiscovery();
    return { store, iv: createInterview({ store, model: (x) => discModel(x) }) };
  })();
  return discReady;
}
// The KPI walk-through reads the company's KPI list and works numbers out from its copy; rebuilt at each start
// so a fresh morning copy is used.
async function kpiReview() {
  const { store } = await discovery();
  const [{ createKpiReview }, { createKpiEngine, loadKpis }] = await Promise.all(["kpi-review.js", "kpi-engine.js"].map(discImport));
  const kpis = loadKpis();
  if (!kpis.length) return null;
  try { discKpi?.engine.close(); } catch {}
  const engine = createKpiEngine();
  discKpi = { engine, kr: createKpiReview({ store, model: (x) => discModel(x), engine, kpis }) };
  return discKpi.kr;
}
ipcMain.handle("discovery:state", async (_e, sessionId) => {
  const { iv } = await discovery(), ws = iv.workspaces();
  const s = sessionId ? iv.session(sessionId) : null;
  const wsId = s?.workspace_id || ws[0]?.id;
  const kpiCount = fs.existsSync(PACK.file("kpis.json")) ? PACK.json("kpis.json").kpis.length : 0;
  return { company: PACK.company.name, workspaces: ws, session: s, coverage: wsId ? iv.coverage(wsId) : null, gaps: wsId ? iv.gaps(wsId) : [], topics: iv.bank.topics.map((t) => ({ id: t.id, label: t.label })),
    kpiCount, progress: wsId && discKpi ? discKpi.kr.progress(wsId) : null };
});
ipcMain.handle("discovery:start", async (_e, { workspaceId, name, person, role, department, lang, mode }) => {
  const { iv } = await discovery();
  const ws = workspaceId ? { id: workspaceId } : iv.startWorkspace({ name: name || (mode === "kpi" ? "KPI check" : "Discovery"), sponsor: person, coordinator: person, departments: [department] });
  log("discovery session", { workspace: ws.id, person, department, lang, mode });
  if (mode === "kpi") { const kr = await kpiReview(); if (!kr) return { error: `${PACK.company.name} has no KPI list yet.` }; return { ...kr.openKpiSession({ workspaceId: ws.id, person, role, department, lang }), mode: "kpi" }; }
  return { ...iv.openSession({ workspaceId: ws.id, person, role, department, lang }), mode: "interview" };
});
ipcMain.handle("discovery:turn", async (_e, { sessionId, turnId, text }) => {
  const { iv, store } = await discovery();
  const kpiMode = store.session(sessionId)?.mode === "kpi";
  try { const r = kpiMode ? await (discKpi?.kr || await kpiReview()).submit({ sessionId, turnId, text }) : await iv.submitTurn({ sessionId, turnId, text }); log("discovery turn", { sessionId, intent: r.intent, facts: r.facts?.length, ms: r.ms }); return r; }
  catch (e) { log("discovery turn failed", e.message); return { error: e.message, say: "Sorry, something went wrong. Could you say that again?" }; }
});
ipcMain.handle("discovery:readback", async (_e, { workspaceId, lang }) => (await discovery()).iv.readBack(workspaceId, lang));
ipcMain.handle("discovery:confirm", async (_e, { sessionId, ids }) => (await discovery()).iv.confirmFacts(sessionId, ids));
ipcMain.handle("discovery:edit", async (_e, { sessionId, n, value }) => (await discovery()).iv.editFact(sessionId, n, value));
app.on("before-quit", () => { try { discModel?.stop?.(); } catch {} });

ipcMain.handle("cases:history", async (_e, caseId) => (await cases()).history(caseId));
ipcMain.handle("cases:step", async () => {
  const rt = await cases();
  try { return await (await caseDemo(rt)).next(); } catch (e) { log("case demo step failed", e.message); return { error: e.message }; }
});
// Approve once, then the executor re-checks the rules and the record and acts once.
ipcMain.handle("cases:approve", async (_e, { personId, proposalId, payloadHash }) => {
  const rt = await cases(), a = rt.approve(proposalId, personId, { payload_hash: payloadHash });
  if (!a.ok) return a;
  const x = rt.execute(proposalId, rt.source.serviceIdentity());
  log("case approved", { proposalId, personId, executed: x.executed });
  return { ok: true, ...x };
});
ipcMain.handle("cases:reject", async (_e, { personId, proposalId, reason }) => (await cases()).reject(proposalId, personId, reason));
ipcMain.handle("cases:policy", async (_e, { personId, action, branches, mode, reason }) => (await cases()).setRule({ adminId: personId, agent: "finance", action, branches, mode, reason }));
ipcMain.handle("cases:reset", async () => {
  if (casesReady) { try { (await casesReady).store.close(); } catch {} casesReady = null; }
  for (const f of CASE_FILES()) fs.rmSync(f, { force: true });
  log("case demo reset");
  return true;
});
const brains = new Map();
let brain = null;
function warmFor(personId) {
  if (!PEOPLE[personId]) return { ask: async () => ({ error: "Choose who you are first." }) };
  // One warm session at a time: switching person stops the previous one (a key never shares a session).
  for (const [id, b] of brains) if (id !== personId) { b.stop(); brains.delete(id); }
  let b = brains.get(personId);
  if (!b || b.dead) { b = usingOwn() ? new OwnBrain(personId) : new Brain(personId); brains.set(personId, b); }
  brain = b; return b;
}
app.on("before-quit", () => { for (const b of brains.values()) b.stop(); });

function runAsk(personId, question, history, lang, progress) { return new Promise((resolve) => {
  const person = PEOPLE[personId];
  if (!person) return resolve({ error: "Choose who you are first." });
  const work = path.join(app.getPath("userData"), "work");
  fs.mkdirSync(work, { recursive: true });
  const mcpFile = path.join(work, `mcp-${person.key}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { prestige: {
    command: CFG.node, args: [CFG.server], env: { VAANI_COMPANY: PACK.id, MSSQL_KEY: person.key, MSSQL_QUERY_TIMEOUT_SECONDS: "180", ...demoEnv() } } } }));
  const own = person.key === "owner" ? [...CERTIFIED, "stock_summary", "stock_cover", "internal_transfers", "service_scorecard", "watchdog"] : null;
  const tools = [...(own || person.tools || CERTIFIED), ...TASK_TOOLS].map((t) => `mcp__prestige__${t}`).join(",");
  const past = (history || []).slice(-6).map((t) => `${t.role === "user" ? "Earlier question" : "Your earlier answer"}: ${t.content}`).join("\n");
  const prompt = `${past ? past + "\n\n" : ""}Question: ${question}`;
  const args = ["-p", prompt, "--system-prompt", rules(person, lang), "--disallowedTools", BUILTINS_OFF,
    "--mcp-config", mcpFile, "--strict-mcp-config", "--allowedTools", tools, "--model", CFG.model,
    "--no-session-persistence", "--output-format", "stream-json", "--verbose"];
  const env = claudeEnv();
  log("ask", { person: personId, lang, question });
  const child = spawn(CFG.claude, args, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
  child.on("error", (err) => log("ask spawn error", err.message));
  asking = child;
  const receipts = []; let finalText = null, isError = false, stderr = "";
  const timer = setTimeout(() => child.kill("SIGTERM"), 240000);
  child.stderr.on("data", (d) => { stderr += d; });
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.type === "assistant") for (const c of m.message?.content || []) {
      if (c.type === "tool_use" && c.name.startsWith("mcp__prestige__")) progress({ stage: "fetch", tool: c.name.replace("mcp__prestige__", "") });
      if (c.type === "thinking" || c.type === "text") progress({ stage: "think" });
    }
    if (m.type === "user") for (const c of m.message?.content || []) {
      if (c.type !== "tool_result") continue;
      const text = Array.isArray(c.content) ? c.content.map((x) => x.text || "").join("") : String(c.content || "");
      try { const j = JSON.parse(text); if (j.receipt) { const { rules: _r, ...r } = j.receipt; receipts.push(r); } else if (j.blocked) receipts.push({ tool: "key_check", your_key_hid: j.reason }); } catch {}
      progress({ stage: "draw" });
    }
    if (m.type === "result") { finalText = m.result; isError = !!m.is_error; }
  });
  child.on("close", (code, signal) => {
    clearTimeout(timer); asking = null;
    log("ask done", { code, signal, ok: finalText != null && !isError, stderr: stderr.slice(0, 500), text: (finalText || "").slice(0, 300) });
    if (signal) return resolve({ cancelled: true });
    if (finalText == null || isError) return resolve({ error: friendly(stderr || finalText || `Claude Code stopped (code ${code}).`) });
    const spec = earSay(parseJson(finalText) || proseSpec(finalText));
    if (!spec) return resolve({ error: "No answer came back. Ask again.", raw: finalText });
    resolve({ spec, receipts });
  });
}); }

// Screen self-test: VAANI_UITEST=/path/shot.png electron .  -> runs VAANI_UITEST_JS in the window (or a default demo), saves a picture, quits.
if (process.env.VAANI_UITEST) {
  app.whenReady().then(async () => {
    const w = createWindow();
    await new Promise((r) => w.webContents.once("did-finish-load", r));
    await new Promise((r) => setTimeout(r, 800));
    const script = process.env.VAANI_UITEST_JS || "uitestDefault()";
    const report = await w.webContents.executeJavaScript(`(async () => { try { return await (${script}); } catch (e) { return { error: String(e && e.stack || e) }; } })()`);
    await new Promise((r) => setTimeout(r, 1200));
    fs.writeFileSync(process.env.VAANI_UITEST, (await w.webContents.capturePage()).toPNG());
    console.log("UITEST", JSON.stringify(report));
    app.exit(0);
  });
}

// Warm-session timing test: VAANI_WARMTEST="q1|q2|q3" VAANI_PERSON=finance electron .  -> times each answer, then quits.
// Add VAANI_OWN_URL=http://127.0.0.1:11434 VAANI_OWN_MODEL=llama3.1 to time the own-model brain instead.
if (process.env.VAANI_WARMTEST) {
  app.whenReady().then(async () => {
    const t0 = Date.now();
    const b = process.env.VAANI_OWN_URL ? new OwnBrain(process.env.VAANI_PERSON || "finance") : warmFor(process.env.VAANI_PERSON || "finance");
    for (const q of process.env.VAANI_WARMTEST.split("|")) {
      const t = Date.now(); let sayAt = null;
      const r = await b.ask(q, process.env.VAANI_LANG || "en-IN", (p) => { if (p.stage === "say") sayAt = Date.now() - t; });
      console.log("WARM", JSON.stringify({ q, ms: Date.now() - t, speak_starts_ms: sayAt, error: r.error || null, headline: r.spec?.headline, why: r.spec?.why, next_step: r.spec?.next_step, chart: r.spec?.chart?.type, tools: (r.receipts || []).map((x) => x.tool) }));
    }
    console.log("WARM total", Date.now() - t0, "ms (includes start-up and warm-up)");
    b.stop(); app.exit(0);
  });
}

// Self-test: VAANI_SELFTEST="question" VAANI_PERSON=finance [VAANI_LANG=hi-IN] [VAANI_HISTORY=json] electron .  -> prints the answer and quits.
if (process.env.VAANI_SELFTEST) {
  app.whenReady().then(async () => {
    const t0 = Date.now();
    const r = await runAsk(process.env.VAANI_PERSON || "finance", process.env.VAANI_SELFTEST, JSON.parse(process.env.VAANI_HISTORY || "[]"),
      process.env.VAANI_LANG || "en-IN", (m) => console.log("progress", JSON.stringify(m)));
    console.log("RESULT", JSON.stringify(r, null, 2), `\n${Date.now() - t0} ms`);
    app.exit(0);
  });
}

// What is spoken should sound like a person said it: figures as people say them ("about 122 percent", "about 8 lakh"),
// no rupee signs or "lakh rupees", and category names in capitals (FOOD PREP) said as words. Only "say" changes; the
// screen keeps the exact figures.
// A colleague starts with what they know and mentions what they don't in passing. When an answer opens with what is
// missing ("Payments aren't something I can pull up, that's for accounts. But Pragnya..."), that sentence goes to the
// end, said as who will know ("Accounts will have the payments."), and the useful part is heard first.
const MISSING_FIRST = /\b(?:isn't|aren't|is not|are not)\s+(?:something|anything|things)\b|\bnot something\b|\b(?:isn't|aren't) in (?:the|my|our) (?:sales|orders)|\bI (?:don't|do not|can't|cannot) (?:have|see|track|pull|check|show|quote|get|map|measure|calculate|work)\b|\b(?:isn't|aren't) (?:with me|in what I)/i;
const TEAMS = [[/\baccounts?\b|payment|credit|overdue|outstanding/i, "Accounts"], [/\blogistics\b|dispatch|deliver|order status|pending order/i, "Logistics"], [/\bdepot\b|stock/i, "The depot"], [/\bASM\b|scheme|incentive|circular|competitor|rival|distribution|white ?space|pin.?code/i, "Your ASM"], [/\bfinance\b|margin/i, "Finance"], [/\bmarketing\b|branding|signage|display/i, "Marketing"]];
function missingLast(t) {
  const parts = t.match(/.+?(?:[.!?।](?=\s|$)|$)/g)?.map((x) => x.trim()).filter(Boolean); if (!parts) return t;
  const first = parts[0]; if (!MISSING_FIRST.test(first)) return t;
  let miss = first, lead = "";
  const but = first.match(/^(.*?)(?:[,;]|\s[—–-])\s*(?:but|though|still)\s+(.+)$/i); // "Payments aren't in the sales figures, but Pragnya..."
  if (but && MISSING_FIRST.test(but[1])) { miss = but[1]; lead = but[2]; }
  let rest = [lead, ...parts.slice(1)].filter(Boolean).join(" ").trim().replace(/^(?:But|However|Still|That said|Meanwhile)[,]?\s+/i, "").replace(/^what I can (?:tell you|flag|see):\s*/i, "").replace(/^what I can (?:tell you|show|see|flag) is (?!which|who|where|what|how)(?:[^:]{0,24}:\s*)?/i, "");
  if (!rest || rest.split(/\s+/).length < 5) return t;
  rest = rest[0].toUpperCase() + rest.slice(1);
  const seg = miss.split(/\s*[—–]\s*|,\s+|\s+-\s+/).find((x) => MISSING_FIRST.test(x) && !/^(?:that|this|it|i)\b/i.test(x)) || miss;
  let subject = seg.split(/\s+(?:isn't|aren't|is not|are not|sits?\b|sit with)/i)[0].replace(/^(?:the|actual|so)\s+/i, "").trim();
  if (!subject || subject.split(/\s+/).length > 8 || /^(?:I|that|this|it)\b/i.test(subject) || MISSING_FIRST.test(subject)) subject = "";
  const team = TEAMS.find(([re]) => re.test(miss));
  const low = subject && subject[0].toLowerCase() + subject.slice(1);
  const who = team ? team[1].replace(/^(Your|The) /, (m) => m.toLowerCase()).replace(/^(Accounts|Logistics|Finance|Marketing)$/, (m) => m.toLowerCase()) : "";
  const tail = low ? `I don't have the ${low} myself${who ? `; ${who} will` : ""}.` : `I don't have that part myself${who ? `; ${who} will` : ""}.`;
  return (rest + (tail ? " " + tail : "")).trim();
}
const earText = (t) => earSay({ say: String(t || "") }).say;
function earSay(spec) {
  if (!spec || typeof spec.say !== "string") return spec;
  let t = missingLast(spec.say);
  t = t.replace(/₹\s?(\d+(?:\.\d+)?)\s?L\b/g, "₹$1 lakh").replace(/₹\s?(\d+(?:\.\d+)?)\s?Cr\b/gi, "₹$1 crore");
  t = t.replace(/\b(\d+(?:\.\d+)?)\s?(L|Ltr|ltr|litres?)\b/g, "$1 litre"); // a 5L cooker is said "5 litre"
  t = t.replace(/₹\s?/g, "").replace(/\b(lakh|crore)s?\s+rupees\b/gi, "$1").replace(/\brs\.?\s?(?=\d)/gi, "");
  t = t.replace(/(\d+(?:\.\d+)?)\s*(%|percent)/gi, (m, n) => `${Math.round(+n)} percent`);
  t = t.replace(/(^|[\s(;,])\+(\d+ percent)/g, "$1up $2").replace(/(^|[\s(;,])[-−–](\d+ percent)/g, "$1down $2");
  t = t.replace(/(\d+)\.(\d)\d*\s*(lakh|lakhs|crore|crores)\b/gi, (m, a, b, u) => { const unit = /^c/i.test(u) ? "crore" : "lakh"; return +a >= 10 ? `about ${b >= 5 ? +a + 1 : a} ${unit}` : `${a}.${b} ${unit}`; });
  t = t.replace(/\b[A-Z][A-Z&]+(?:\s+[A-Z][A-Z&]+)+\b|\b(?:COOKWARE|COOKING|ACCESSORIES|OTHERS)\b/g, (m) => m.length > 3 && !/^(PSK|ARD|MTD|YTD|QTD)$/.test(m) ? m.toLowerCase() : m);
  t = t.replace(/\bPOSM\b|\bPOS material\b|\bPOP material\b/g, "display material").replace(/\bSKUs\b/g, "products").replace(/\bSKU\b/g, "product");
  t = t.replace(/\bM\/[Ss]\.?\s+/g, ""); // "M/S Vijaya Lakshmi" is said "Vijaya Lakshmi"
  t = t.replace(/\s*\(([^()]{1,45})\)/g, (m, x) => /^[a-z ]+\/[a-z ]+$/i.test(x) ? `, ${x.replace(/\s*\/\s*/g, " or ")},` : ""); // brackets can't be heard
  t = t.replace(/\b(?:(?:is|are|was|were|has been|have been) )?up (?:by )?(over |more than |nearly |about |almost )?(\d{3,4}) percent\b/gi, (m, q, n) => { const x = 1 + n / 100; return x < 2.4 ? "more than doubled" : x < 3.5 ? "nearly tripled" : x < 4.5 ? "about quadrupled" : "grown several times over"; });
  t = t.replace(/\bdown (?:by )?100 percent\b/gi, "stopped completely");
  t = t.replace(/\babout about\b/gi, "about").replace(/\s{2,}/g, " ").trim().replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  return { ...spec, say: t };
}
function parseJson(t) {
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  if (a >= 0) for (const end of ["}", "}}", "]}", "\"}"]) { try { return JSON.parse(t.slice(a, b > a ? b + 1 : undefined) + end); } catch {} } // a closing brace forgotten
  // Broken or cut-off JSON (a long table, a stray quote): keep what can be read, so the raw text is never spoken aloud.
  if (/"say"\s*:/.test(t)) {
    const field = (k) => { const m = t.match(new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`)); if (!m) return null; try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; } };
    const say = field("say");
    if (say) { log("answer json repaired", { length: t.length }); return { say, headline: field("headline") || say.split(/(?<=[.!?।])\s/)[0], tiles: null, chart: null, table: null, why: field("why") || null, next_step: field("next_step") || null, followups: [] }; }
  }
  return null;
}
// A plain-text reply instead of the usual shape is still an answer: its first paragraph is said and is the headline,
// a "Next step:" line goes to the next step, and markdown marks (**, #, -) are taken out so they are not read aloud.
function proseSpec(t) {
  const text = String(t || "").trim(); if (!text) return null;
  const clean = (x) => x.replace(/\*\*|__|`/g, "").replace(/^\s*(#+|[-*•])\s*/gm, "").trim();
  const next = text.match(/\*{0,2}(?:next step|do next)\*{0,2}\s*:\s*\*{0,2}([^\n]+)/i);
  const body = clean(text.replace(next ? next[0] : "", "")).split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  const say = body[0] || clean(text);
  return { say, headline: say.split(/(?<=[.!?।])\s/)[0], ...(next ? { next_step: clean(next[1]) } : {}), ...(body.length > 1 ? { why: body.slice(1).join(" ") } : {}) };
}
function friendly(t) {
  if (/log ?in|auth|credential/i.test(t)) return "Vaani's AI has been signed out on this Mac (the sign-in expires from time to time). Quick questions like revenue, target and branch ranking still work. To fix it, open Terminal, type: claude auth login, and sign in in the browser.";
  if (/usage limit|rate limit/i.test(t)) return "Your Claude usage limit is reached for now. Try again later.";
  return "Something went wrong while answering. Ask again in a moment.";
}
