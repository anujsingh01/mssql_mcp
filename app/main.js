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

// Demo sign-in. In the real product this is the person's Microsoft work login, checked on a company server.
const PEOPLE = {
  owner: { label: "Owner", key: "owner", scope: "Everything · plus the watchdog" },
  finance: { label: "Head of Finance", key: "finance", scope: "All regions · certified questions" },
  "sales-head": { label: "Head of Sales", key: "sales-head", scope: "All sales · every region and channel" },
  "region-south": { label: "South region head", key: "region-south", scope: "South region only" },
  "branch-chennai": { label: "Chennai branch manager", key: "branch-chennai", scope: "Chennai only" },
  "channel-ecommerce": { label: "E-commerce channel head", key: "channel-ecommerce", scope: "E-commerce and quick commerce only" },
  "segment-appliances": { label: "Appliances business head", key: "segment-appliances", scope: "Appliances products only" },
};
// Roles whose data is not verified yet: shown on the sign-in screen, not usable.
const COMING = [
  { label: "Supply chain head", why: "Needs the stock tables checked first" },
  { label: "Service head", why: "Needs the complaint tables checked first" },
  { label: "Field sales rep", why: "Needs a list of which rep owns which customers" },
];
const CERTIFIED = ["sales_summary", "why_did_it_move", "branch_rank", "top_list", "lost_customers"];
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
if (!process.env.VAANI_SELFTEST && !process.env.VAANI_UITEST) app.whenReady().then(() => {
  if (!app.isPackaged && process.platform === "darwin") app.dock.setIcon(path.join(__dirname, "build/vaani.png"));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => app.quit());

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
ipcMain.handle("listen:start", (e, lang) => {
  if (listener) return true;
  if (!LANG_NAMES[lang]) lang = "en-IN";
  const send = (m) => { log("voice", m); if (!e.sender.isDestroyed()) e.sender.send("listen:event", m); };
  log("voice start", lang);
  listener = spawn(HELPER, [lang], { stdio: ["pipe", "pipe", "pipe"] });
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
The person speaks; their words reach you as text and may contain small transcription slips.
Use the tools to get numbers. Never invent or estimate a figure: every number you show must come from a tool result in this conversation. Revenue means domestic revenue in rupees. Pieces means units sold. The tools compare a period with the same dates last year; keep it that way.
Write money in crore with 2 decimals (for example "₹182.19 Cr") or lakh for small values; pieces in lakh or crore Indian style; percentages to 1 decimal.
Choose the visual that fits:
- one or two headline numbers: tiles only, chart null
- this period against last year for a few items: "bar" with two series named "This period" and "Last year"
- what caused a change: "waterfall" (base = last year's total, steps = the biggest causes, plus "Everything else" if non-zero; end = this period's total)
- a ranking: "hbar" with one series
- shares of a total (up to 6 slices): "doughnut"
If a tool result says "blocked", explain politely in "say" and offer the alternative it gives. If a tool fails because the database cannot be reached, say that the VPN may be off.
If the question cannot be answered with the tools, say what you can answer instead.
Follow-ups: if the new question changes the previous answer ("only the South", "now by branch", "what about last quarter", "and pieces?"), apply that change to the previous question and answer again.
Language: write "headline", "say", tile labels, chart title and followups in ${LANG_NAMES[lang] || "English"}${lang && lang !== "en-IN" ? ", in its own script" : ""}. Keep numbers as digits and keep branch, channel and product names as they are.
Reply with ONLY one JSON object and no other text:
{"headline": "one short sentence with the key number",
 "say": "one or two short sentences to read aloud; write crore, lakh and percent as words, no symbols",
 "tiles": [{"label": "...", "value": "...", "change": "+12.3% vs last year", "tone": "good|bad|neutral"}],
 "chart": null or {"type": "bar|hbar|doughnut|waterfall", "title": "...", "unit": "₹ Cr|pieces|%", "labels": ["..."], "series": [{"name": "...", "values": [numbers]}], "base": {"label": "...", "value": number}, "end_label": "..."},
 "table": null or {"columns": ["..."], "rows": [["...", "..."]]},
 "followups": ["a short next question", "another"]}
At most 4 tiles, 12 chart items and 12 table rows. Chart values are plain numbers in the chart's unit (for "₹ Cr" give crore). "base" and "end_label" are for waterfall only.`;

let asking = null;
ipcMain.handle("ask:cancel", () => { if (asking) asking.kill("SIGTERM"); return true; });
ipcMain.handle("ask", (e, { personId, question, history, lang }) =>
  runAsk(personId, question, history, lang, (m) => { if (!e.sender.isDestroyed()) e.sender.send("ask:progress", m); }));

function runAsk(personId, question, history, lang, progress) { return new Promise((resolve) => {
  const person = PEOPLE[personId];
  if (!person) return resolve({ error: "Choose who you are first." });
  const work = path.join(app.getPath("userData"), "work");
  fs.mkdirSync(work, { recursive: true });
  const mcpFile = path.join(work, `mcp-${person.key}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { prestige: {
    command: CFG.node, args: [CFG.server], env: { MSSQL_KEY: person.key, MSSQL_QUERY_TIMEOUT_SECONDS: "180" } } } }));
  const tools = [...CERTIFIED, ...(person.key === "owner" ? ["watchdog"] : [])].map((t) => `mcp__prestige__${t}`).join(",");
  const past = (history || []).slice(-6).map((t) => `${t.role === "user" ? "Earlier question" : "Your earlier answer"}: ${t.content}`).join("\n");
  const prompt = `${past ? past + "\n\n" : ""}Question: ${question}`;
  const args = ["-p", prompt, "--system-prompt", rules(person, lang), "--disallowedTools", BUILTINS_OFF,
    "--mcp-config", mcpFile, "--strict-mcp-config", "--allowedTools", tools, "--model", CFG.model,
    "--no-session-persistence", "--output-format", "stream-json", "--verbose"];
  const env = { ...process.env, PATH: `${path.dirname(CFG.node)}:${path.dirname(CFG.claude)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: os.homedir() };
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
    const spec = parseJson(finalText);
    if (!spec) return resolve({ error: "The answer came back in the wrong shape. Ask again, perhaps more simply.", raw: finalText });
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
