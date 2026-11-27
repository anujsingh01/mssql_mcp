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

// Demo sign-in. In the real product this is the person's Microsoft work login, checked on a company server.
const PEOPLE = {
  owner: { label: "Owner", key: "owner", scope: "Everything · plus the watchdog" },
  finance: { label: "Head of Finance", key: "finance", scope: "All regions · certified questions" },
  "sales-head": { label: "Head of Sales", key: "sales-head", scope: "All sales · every region and channel" },
  "region-south": { label: "South region head", key: "region-south", scope: "South region only" },
  "branch-chennai": { label: "Chennai branch manager", key: "branch-chennai", scope: "Chennai only" },
  "channel-ecommerce": { label: "E-commerce channel head", key: "channel-ecommerce", scope: "E-commerce and quick commerce only" },
  "segment-appliances": { label: "Appliances business head", key: "segment-appliances", scope: "Appliances products only" },
  supply: { label: "Supply chain head", key: "supply", scope: "Stock, stock cover and transfers · no customer prices", tools: ["stock_summary", "stock_cover", "internal_transfers"] },
  service: { label: "Service head", key: "service", scope: "Monthly service scorecard", tools: ["service_scorecard"] },
  "rep-2782": { label: "Field sales rep", key: "rep-2782", scope: "Vijaya Kumar P, Chennai · own customers only" },
};
// Roles whose data is not verified yet: shown on the sign-in screen, not usable.
const COMING = [
  { label: "Live service tickets", why: "No current tickets reach the database; IT needs to load the nightly ticket files" },
  { label: "Channel targets", why: "TTK needs to say which channel number in the target table is which channel" },
];
const CERTIFIED = ["sales_summary", "why_did_it_move", "branch_rank", "top_list", "lost_customers", "sales_trend", "month_end_forecast", "target_progress"];
const TASK_TOOLS = ["find_people", "create_task", "find_tasks", "add_task_note", "update_task",
  "project_evidence", "find_project_member", "create_project_task", "project_tasks", "reassign_project_task"];
// The business memory: plain-language facts about the company, read fresh each time a session starts.
const CONTEXT_FILE = path.join(path.dirname(CFG.server), "../config/business-context.md");
const businessContext = () => { try { return fs.readFileSync(CONTEXT_FILE, "utf8"); } catch { return ""; } };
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
  if (!app.isPackaged && process.platform === "darwin") app.dock.setIcon(path.join(__dirname, "build/vaani.png"));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
// On a Mac, closing the window keeps Vaani running in the Dock; clicking the Dock icon opens it again.
app.on("window-all-closed", () => { if (process.platform !== "darwin" || process.env.VAANI_SELFTEST || process.env.VAANI_UITEST || process.env.VAANI_WARMTEST) app.quit(); });

ipcMain.handle("people", () => ({ people: Object.entries(PEOPLE).map(([id, p]) => ({ id, label: p.label, scope: p.scope })), coming: COMING }));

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

let listener = null;
ipcMain.handle("listen:start", (e, lang, auto) => {
  if (listener) return true;
  if (!LANG_NAMES[lang]) lang = "en-IN";
  const send = (m) => { log("voice", m); if (!e.sender.isDestroyed()) e.sender.send("listen:event", m); };
  log("voice start", lang);
  // Hands-free: a 1.3-second pause ends the sentence; 8 seconds of silence ends listening.
  listener = spawn(HELPER, auto ? [lang, "--auto", "1.3", "8"] : [lang], { stdio: ["pipe", "pipe", "pipe"] });
  readline.createInterface({ input: listener.stdout }).on("line", (l) => { try { send(JSON.parse(l)); } catch {} });
  listener.on("error", (err) => send({ type: "error", message: `The voice helper did not start: ${err.message}` }));
  listener.stderr.on("data", (d) => log("voice stderr", String(d)));
  listener.on("exit", (code, signal) => {
    log("voice exit", { code, signal });
    if (signal) send({ type: "error", message: "Voice stopped unexpectedly. macOS may need permission for Vaani in System Settings, Privacy and Security." });
    send({ type: "ended" }); listener = null;
  });
  return true;
});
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
async function elevenTTS(text, v, file, key = elKey()) {
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(v.id)}?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: v.model, voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) { const body = await r.text(); log("elevenlabs failed", r.status, body.slice(0, 300)); lastElError = /ivc_not_permitted|cloned voices/i.test(body) ? "This voice is an instant clone, which your ElevenLabs plan does not allow. Pick another voice." : /quota|credits/i.test(body) ? "Your ElevenLabs credits have run out." : `ElevenLabs refused (${r.status}).`; return false; }
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    return fs.statSync(file).size > 1000;
  } catch (e) { log("elevenlabs error", e.message); return false; }
}
const synth = (text, v, file) => (v.engine === "elevenlabs" ? elevenTTS(text, v, file) : microsoftTTS(text, v.id, file));
const announce = (e, state, text) => { try { if (!e.sender.isDestroyed()) e.sender.send("speak:state", { state, text }); } catch {} };
ipcMain.handle("speak", async (_e, { text, gender, lang, fallbackId }) => {
  if (speaking) speaking.kill("SIGTERM");
  const seq = ++speakSeq;
  text = String(text || "").slice(0, 2000);
  if (!text.trim()) return true;
  const v = voiceFor(lang, gender);
  const file = path.join(app.getPath("temp"), `vaani-say-${process.pid}-${seq}.mp3`);
  let ok = await synth(text, v, file);
  if (!ok && v.engine === "elevenlabs") ok = await microsoftTTS(text, (NEURAL[lang] || NEURAL["en-IN"])[gender === "male" ? "male" : "female"], file);
  if (seq !== speakSeq) return true; // a newer answer started meanwhile
  announce(_e, "start", text);
  if (ok) { log("spoke", { engine: v.engine, voice: v.id }); await play("/usr/bin/afplay", [file]); fs.rm(file, () => {}); announce(_e, "end", text); return true; }
  log("spoke", { engine: "mac", voice: fallbackId });
  await play(SPEAKER, [String(fallbackId || ""), "1"], text);
  announce(_e, "end", text);
  return true;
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
ipcMain.handle("vtt:signout", () => { const s = readSettings(); delete s.vtt; writeSettings(s); for (const b of brains.values()) b.stop(); brains.clear(); return true; });

// ---------- feedback: a tester's correction kept with the exact answer, tools and receipts, for review ----------
const FEEDBACK = path.join(app.getPath("userData"), "feedback.jsonl");
ipcMain.handle("feedback:save", (_e, f) => {
  const strip = (s) => String(s || "").replace(/\b\d{10}\b/g, "[phone]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]"); // keep personal contact details out
  const row = { id: `fb-${Date.now()}`, at: new Date().toISOString(), person: f.person, question: f.question, answer: f.spec, receipts: f.receipts,
    tools: (f.tools || []).map((t) => ({ name: t.name, input: t.input, result: strip(t.result).slice(0, 4000) })), correction: strip(f.correction),
    status: "awaiting review", note: "Check the evidence before this is used for training or evaluation." };
  fs.mkdirSync(path.dirname(FEEDBACK), { recursive: true }); fs.appendFileSync(FEEDBACK, JSON.stringify(row) + "\n");
  log("feedback saved", { id: row.id, person: f.person });
  return { ok: true, id: row.id };
});

// ---------- instant replies: short phrases recorded ahead in the chosen voice, played the moment you ask ----------
const PHRASES = {
  "en-IN": {
    question: () => ["Let me check that for you.", "Sure, one moment.", "Got it, pulling the numbers now.", "Okay, looking into it."],
    brief: () => [`${greeting("en")} Let me pull together your brief.`],
    bye: () => ["Okay, I'll be here when you need me."],
  },
  "hi-IN": {
    question: (g) => g === "male" ? ["ज़रूर, मैं अभी देखता हूँ।", "एक पल, आंकड़े निकाल रहा हूँ।", "ठीक है, देखता हूँ।"] : ["ज़रूर, मैं अभी देखती हूँ।", "एक पल, आंकड़े निकाल रही हूँ।", "ठीक है, देखती हूँ।"],
    brief: (g) => [`${greeting("hi")} आपकी आज की रिपोर्ट तैयार ${g === "male" ? "कर रहा" : "कर रही"} हूँ।`],
    bye: () => ["ठीक है, जब ज़रूरत हो, बुला लीजिए।"],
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
  for (const kind of ["question", "brief", "bye"]) for (const t of PHRASES[lang]?.[kind](gender) || []) await makeClip(v, t);
}
ipcMain.handle("voice:prepare", (_e, lang, gender) => { prepareClips(lang, gender); return true; });
ipcMain.handle("filler", async (e, { kind, lang, gender }) => {
  const list = PHRASES[lang]?.[kind]?.(gender) || PHRASES["en-IN"][kind](gender);
  const text = list[Math.floor(Math.random() * list.length)];
  const file = clipFile(voiceFor(lang, gender), text);
  if (speaking) speaking.kill("SIGTERM");
  const seq = ++speakSeq;
  announce(e, "start", text);
  if (fs.existsSync(file)) { await play("/usr/bin/afplay", [file]); announce(e, "end", text); return true; }
  prepareClips(lang, gender); // not recorded yet: say it with the Mac voice now, record it for next time
  if (seq === speakSeq) await play(SPEAKER, ["", "1.05"], text);
  announce(e, "end", text);
  return true;
});

ipcMain.handle("speak:stop", () => { speakSeq++; if (speaking) speaking.kill("SIGTERM"); speaking = null; return true; });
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

// ---------- pinned tiles: each person's own home wall, kept on this Mac ----------
const pinFile = (personId) => path.join(app.getPath("userData"), `pins-${String(personId).replace(/[^a-z0-9-]/gi, "")}.json`);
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
const rules = (person, lang) => `You are Vaani, the voice analyst of TTK Prestige, a kitchen appliance company. You are answering for: ${person.label} (${person.scope}).
Business memory (facts about the company; use them to explain, never as numbers):
${businessContext()}
---
The person speaks; their words reach you as text and may contain small transcription slips.
Use the tools to get numbers. Never invent or estimate a figure: every number you show must come from a tool result in this conversation. Revenue means domestic revenue in rupees. Pieces means units sold. The tools compare a period with the same dates last year; keep it that way.
Write money in crore with 2 decimals (for example "₹182.19 Cr") or lakh for small values; pieces in lakh or crore Indian style; percentages to 1 decimal.
Choose the visual that fits:
- one or two headline numbers: tiles only, chart null
- this period against last year for a few items: "bar" with two series named "This period" and "Last year"
- what caused a change: "waterfall" (base = last year's total, steps = the biggest causes, plus "Everything else" if non-zero; end = this period's total)
- a ranking: "hbar" with one series
- shares of a total (up to 6 slices): "doughnut"
- a trend over months: "line" with two series named "This year" and "Last year"
- a month-end forecast: tiles (so far, forecast, last year's full month), chart null
- progress against target: tiles (target, achieved, achievement %, needed per day), chart null or a "bar" of target against achieved; say in one short phrase that these are planning targets about 1% different from the dashboard
Tasks: tasks live in Voice to Tick (speech may hear it as "voice system", "voice to take", "voice tick" or "the system"; these all mean Voice to Tick, never a person). To assign work, use find_people, then create_task (one task per case). If more than one person matches a name, ask one short question ("Ravi Kumar or Ravi Shankar?") and create nothing yet. If the user asks who should do it, use find_people with a job or department word (for example "data", "master data", "finance") and suggest those people. If the user does not know who, or says to just put it in Voice to Tick, create the task without an owner and say it is waiting on the board for someone to pick an owner. Never refuse because a name is missing. Turn "Friday", "tomorrow" or "next week" into a date using today's date given with the question. "Those two", "both cases" and similar mean the items in your previous answer. Put the branch, dealer and the figures you found into the task detail. Say a task is created only after create_task returns its id. For "what is left" or "what is pending", use find_tasks. If the task tools say Voice to Tick is not connected, say so and suggest signing in under Settings.
Projects (demo stand-in until Voice to Tick has projects; always say "demo project data" once when you use them): for "why is X late", use project_evidence and report the blocker, what is missing (for example no dispatch date, no documented delay reason) and any conflicting records with a suggestion to verify; never blame a person without evidence. To act on a finding in another project ("in Procurement Follow-ups, give Neha a task to ..."), keep the first project as the source, use find_project_member in the destination project, then create_project_task once, carrying the material or task reference; leave the due date empty unless the user gave one. If two people match, ask once which one using their role and city, keep the pending task in mind, and create it as soon as the user answers. Confirm only with the task id the tool returns. If a tool says the user cannot write in a project, explain that plainly and create nothing. If reassigning a task to another project and it is unclear, ask whether to move or copy it.
Think like an analyst: when the numbers move, check what drove them (another tool call is fine) before answering, and connect it to the business memory (for example the Diwali shift).
If a receipt carries a "warning", mention it briefly in "say". If the data is from a past month (for example a monthly scorecard), name that month in the headline instead of saying "this month". If a tool result says "blocked", explain politely in "say" and offer the alternative it gives. If a tool fails because the database cannot be reached, say that the VPN may be off.
If the question cannot be answered with the tools, say what you can answer instead.
Follow-ups: if the new question is short and refers back to the previous answer ("only the South", "now by branch", "what about last quarter", "and pieces?"), apply that change to the previous question and answer again. A complete new question (it names its own measure and period) starts fresh: do not carry over earlier filters such as a region or branch.
${lang ? `Language: write "say", "headline", tile labels, chart title and followups in ${LANG_NAMES[lang] || "English"}${lang !== "en-IN" ? ", in its own script" : ""}.` : `Language: each question starts with [Answer in <language>]; write "say", "headline", tile labels, chart title and followups in that language (Hindi in Devanagari script).`} Keep numbers as digits and keep branch, channel and product names as they are.
Always reply with ONLY one JSON object and no other text, with "say" first, even for small talk or a question that seems cut off (then "say" asks the person to finish, and the other fields are null):
{"say": "two or three short sentences spoken like a friendly colleague talking, not a report: natural Indian English (or Hindi), contractions, round numbers for the ear (about 287 crore, up roughly a third), the answer first, then why, then a suggestion; write crore, lakh and percent as words, no symbols",
 "headline": "one short sentence with the key number",
 "tiles": [{"label": "...", "value": "...", "change": "+12.3% vs last year", "tone": "good|bad|neutral"}],
 "chart": null or {"type": "bar|hbar|doughnut|waterfall|line", "title": "...", "unit": "₹ Cr|pieces|%", "labels": ["..."], "series": [{"name": "...", "values": [numbers]}], "base": {"label": "...", "value": number}, "end_label": "..."},
 "table": null or {"columns": ["..."], "rows": [["...", "..."]]},
 "why": "one sentence on what drove it, in business terms, from the tool results and the business memory",
 "next_step": "one practical action for this person this week",
 "followups": ["a short next question", "another"]}
At most 4 tiles, 12 chart items and 12 table rows. Chart values are plain numbers in the chart's unit (for "₹ Cr" give crore). "base" and "end_label" are for waterfall only.`;

let asking = null;
ipcMain.handle("ask:cancel", () => { if (asking) asking.kill("SIGTERM"); if (brain) brain.cancel(); return true; });
ipcMain.handle("ask", (e, { personId, question, history, lang, fresh }) => {
  const progress = (msg) => { if (!e.sender.isDestroyed()) e.sender.send("ask:progress", msg); };
  // Pin refreshes ask "fresh", outside the conversation; everything else goes to the warm session.
  if (fresh || process.env.VAANI_COLD) return runAsk(personId, question, history, lang, progress);
  return warmFor(personId).ask(question, lang, progress);
});
ipcMain.handle("brain:warm", (_e, personId) => { warmFor(personId); return true; });

// ---------- the warm brain: one running Claude Code session per signed-in person ----------
// Starting Claude Code, its tools and the key server takes several seconds; doing it once at sign-in
// (with a short warm-up) makes every later question start immediately. The session also remembers the
// conversation, so "only the South" just works.
// USER and LOGNAME let Claude Code find its sign-in in the Mac keychain, however Vaani was opened.
function claudeEnv() {
  const u = os.userInfo().username, v = vttAuth();
  return { ...process.env, PATH: `${path.dirname(CFG.node)}:${path.dirname(CFG.claude)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: os.homedir(), USER: u, LOGNAME: u,
    // The key server inherits these and uses them for Voice to Tick tasks (never written to a file).
    ...(v ? { VTT_URL: v.url, VTT_TOKEN: v.token } : {}) };
}
function sessionArgs(person, lang) {
  const work = path.join(app.getPath("userData"), "work");
  fs.mkdirSync(work, { recursive: true });
  const mcpFile = path.join(work, `mcp-${person.key}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { prestige: {
    command: CFG.node, args: [CFG.server], env: { MSSQL_KEY: person.key, MSSQL_QUERY_TIMEOUT_SECONDS: "180" } } } }));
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
    return this.send(`[Answer in ${LANG_NAMES[lang] || "English"}] [Today is ${today}] ${question}`, lang, progress);
  }
  pump() {
    if (this.current || !this.queue.length || this.dead) return;
    this.current = this.queue.shift(); this.current.t0 = Date.now();
    this.current.timer = setTimeout(() => { log("brain turn timed out"); this.cancel(); }, 180000);
    this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: this.current.text }] } }) + "\n");
  }
  cancel() { if (this.current) { this.current.cancelled = true; this.proc.kill("SIGTERM"); } }
  stop() { this.dead = true; try { this.proc.kill("SIGTERM"); } catch {} }
  onLine(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    const cur = this.current; if (!cur) return;
    const progress = cur.progress;
    if (m.type === "stream_event") {
      const ev = m.event || {};
      if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use" && ev.content_block.name.startsWith("mcp__prestige__")) progress({ stage: "fetch", tool: ev.content_block.name.replace("mcp__prestige__", "") });
      if (ev.type === "content_block_start" && ev.content_block?.type === "text") cur.buf = "";
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
        cur.buf += ev.delta.text;
        // Speak as soon as the "say" sentence is complete, while the rest of the answer is still being written.
        if (!cur.said && !cur.warmup) {
          const mm = cur.buf.match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (mm) { cur.said = true; try { progress({ stage: "say", text: JSON.parse(`"${mm[1]}"`), ms: Date.now() - cur.t0 }); } catch {} }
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
      const t = cur.tools.find((x) => x.id === c.tool_use_id); if (t) t.result = text.slice(0, 4000); // trimmed copy for feedback review
      try { const j = JSON.parse(text); if (j.receipt) { const { rules: _r, ...r } = j.receipt; cur.receipts.push(r); } else if (j.blocked) cur.receipts.push({ tool: "key_check", your_key_hid: j.reason }); } catch {}
      progress({ stage: "draw" });
    }
    if (m.type === "result") {
      clearTimeout(cur.timer); this.current = null;
      const ms = Date.now() - cur.t0;
      log(cur.warmup ? "brain warm" : "ask done", { person: this.personId, ms, ok: !m.is_error, warm: true, text: String(m.result || "").slice(0, 200) });
      if (m.is_error) cur.resolve({ error: friendly(String(m.result || "")) });
      else {
        const text = String(m.result || "").trim();
        // A plain sentence instead of the usual shape (small talk, a half-heard question) is still an answer: say it.
        const spec = parseJson(text) || (text ? { say: text, headline: text } : null);
        cur.resolve(spec ? { spec, receipts: cur.receipts, tools: cur.tools.map(({ id, ...t }) => t), ms } : { error: "No answer came back. Ask again.", raw: m.result });
      }
      this.pump();
    }
  }
}
const brains = new Map();
let brain = null;
function warmFor(personId) {
  if (!PEOPLE[personId]) return { ask: async () => ({ error: "Choose who you are first." }) };
  // One warm session at a time: switching person stops the previous one (a key never shares a session).
  for (const [id, b] of brains) if (id !== personId) { b.stop(); brains.delete(id); }
  let b = brains.get(personId);
  if (!b || b.dead) { b = new Brain(personId); brains.set(personId, b); }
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
    command: CFG.node, args: [CFG.server], env: { MSSQL_KEY: person.key, MSSQL_QUERY_TIMEOUT_SECONDS: "180" } } } }));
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
    const spec = parseJson(finalText) || (String(finalText).trim() ? { say: String(finalText).trim(), headline: String(finalText).trim() } : null);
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
if (process.env.VAANI_WARMTEST) {
  app.whenReady().then(async () => {
    const t0 = Date.now();
    const b = warmFor(process.env.VAANI_PERSON || "finance");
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

function parseJson(t) {
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return null;
}
function friendly(t) {
  if (/log ?in|auth|credential/i.test(t)) return "Claude Code is not signed in on this Mac. Open Terminal, run claude, and sign in.";
  if (/usage limit|rate limit/i.test(t)) return "Your Claude usage limit is reached for now. Try again later.";
  return "Something went wrong while answering. Ask again in a moment.";
}
