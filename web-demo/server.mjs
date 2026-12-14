#!/usr/bin/env node
// Vaani web demo: one page where invited visitors talk to Vaani for a short, timed session.
// Everything behind it is the made-up demo company (Northwind Kitchens). No real company data is reachable:
// the sales roles use the demo company's own copy, the other roles use the made-up records in ./data.
// Open by default: anyone with the link can start. Set DEMO_CODES=required to need a one-time code
// (node web-demo/codes.mjs new 5). Sessions are timed and capped either way.
// Create a file named OFF in web-demo/state to pause the demo at once.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { accounts } from "./accounts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
process.env.VAANI_COMPANY = "northwind-demo";
const require = createRequire(import.meta.url);
const { rules } = require(path.join(ROOT, "brain", "rules.cjs"));
// On this Mac the paths come from the app's config; on a cloud server from environment settings.
let MAC = {}; try { MAC = JSON.parse(fs.readFileSync(path.join(ROOT, "app", "vaani.config.json"), "utf8")); } catch {}
const CFG = { node: process.env.NODE_BIN || MAC.node || process.execPath, claude: process.env.CLAUDE_BIN || MAC.claude || "claude",
  server: path.join(ROOT, "src", "server.js"), model: process.env.DEMO_MODEL || MAC.model || "sonnet" };

const PORT = Number(process.env.PORT || process.env.DEMO_PORT || 8790);
const HOST = process.env.DEMO_HOST || "127.0.0.1";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";   // set on the cloud server; empty turns the admin page off
const BOOK_URL = process.env.BOOK_URL || "";
const SESSION_MIN = Number(process.env.DEMO_MINUTES || 10);
const MAX_QUESTIONS = 30;          // per session
const MAX_LIVE_SESSIONS = 3;       // at the same time
const MAX_STARTS_PER_DAY = 40;     // all sessions together
const NEED_CODE = process.env.DEMO_CODES === "required";
// Vaani's own voice, the same as the desktop app: ElevenLabs with the key kept on this server only. Only Vaani's
// answers in a live session are ever voiced (never text sent by the browser). Without a key the page uses the
// browser's voice.
// The key can be pasted in the admin page (kept in the state folder, readable only by this server), else it comes
// from the server's settings.
const EL_FILE = path.join(process.env.DEMO_STATE || path.join(HERE, "state"), "voice-key");
const elKey = () => { try { return fs.readFileSync(EL_FILE, "utf8").trim(); } catch { return process.env.ELEVENLABS_API_KEY || ""; } };
const elSaved = () => { try { return fs.statSync(EL_FILE).mtime.toISOString(); } catch { return null; } };
// The AI key works the same way: pasted in the admin page (kept on this server only), else the server's settings.
// No key ever goes to a visitor's browser or to the desktop app: they only ever talk to this server.
const AI_FILE = path.join(process.env.DEMO_STATE || path.join(HERE, "state"), "ai-key");
const aiKey = () => { try { return fs.readFileSync(AI_FILE, "utf8").trim(); } catch { return process.env.ANTHROPIC_API_KEY || ""; } };
const aiSaved = () => { try { return fs.statSync(AI_FILE).mtime.toISOString(); } catch { return null; } };
// Hearing for the desktop app (and browsers that can't listen): the recording is turned into words here, with the
// same ElevenLabs key, so the person's computer needs no key and no speech engine of its own.
const STT_MODEL = process.env.DEMO_STT_MODEL || "scribe_v2";
const EL_VOICE = process.env.DEMO_VOICE_ID || "UQYXRSVud1Yrbq8pDr7d";
const EL_MODEL = process.env.DEMO_VOICE_MODEL || "eleven_turbo_v2_5";
const VOICE_FEEL = { stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true };
const MAX_Q_CHARS = 400;
// Signed-in people (the desktop app): they sign in with their Voice to Tick account, get no demo timer, and Vaani
// creates and follows tasks in Voice to Tick as them. Needs Voice to Tick's address on this server's network.
const VTT_URL = (process.env.VTT_INTERNAL_URL || "").replace(/\/+$/, "");
const SIGNIN_DAYS = Number(process.env.SIGNIN_DAYS || 30);
// Which figures a signed-in person sees. The admin picks one per person; until then, tasks only.
const VIEWS = {
  owner: { key: "owner", label: "Owner", scope: "All branches and channels" },
  finance: { key: "finance", label: "Head of Finance", scope: "All branches and channels" },
  "sales-head": { key: "finance", label: "Sales head", scope: "All branches and channels" },
  "branch-northgate": { key: "branch-northgate", label: "Northgate branch manager", scope: "Northgate branch only" },
  "channel-online": { key: "channel-online", label: "Online channel head", scope: "Online customers only" },
};
const TASK_TOOLS = ["find_people", "create_task", "find_tasks", "add_task_note", "update_task", "check_late_tasks"];
const STATE = process.env.DEMO_STATE || path.join(HERE, "state");
const CODES = path.join(STATE, "codes.json");
const LOG = path.join(STATE, "demo.log");
fs.mkdirSync(STATE, { recursive: true });

const log = (what, data = {}) => fs.appendFileSync(LOG, `${new Date().toISOString()} ${what} ${JSON.stringify(data)}\n`);
const readCodes = () => { try { return JSON.parse(fs.readFileSync(CODES, "utf8")); } catch { return {}; } };
const writeCodes = (c) => fs.writeFileSync(CODES, JSON.stringify(c, null, 2));
const paused = () => fs.existsSync(path.join(STATE, "OFF"));
const ACC = accounts(STATE);

const CERTIFIED = ["sales_summary", "why_did_it_move", "branch_rank", "top_list", "lost_customers", "sales_trend", "month_end_forecast",
  "target_progress", "budget_vs_actual", "customer_history", "dealer_list", "dealer_snapshot", "category_mix", "cross_sell", "new_launches",
  "season_plan", "rep_rank", "search_documents", "daily_sales"];
const BUILTINS_OFF = "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite,MultiEdit";

// Who a visitor can talk to. Sales roles read the demo company's sales copy through its own access key;
// the others read one made-up records file each.
const ROLES = {
  "sales-head": { label: "Sales head", scope: "All branches and channels (demo company)", key: "finance" },
  finance: { label: "Head of Finance", scope: "All branches (demo company)", key: "finance" },
  branch: { label: "Northgate branch manager", scope: "Northgate only (demo company)", key: "branch-northgate" },
  hr: { label: "HR head", scope: "All branches (demo company)", records: "hr.md" },
  supply: { label: "Supply head", scope: "All branches (demo company)", records: "supply.md" },
  service: { label: "Service head", scope: "All branches (demo company)", records: "service.md" },
};

// A records role works only when its records file was shipped with the build.
const available = (id) => !!ROLES[id] && (!ROLES[id].records || fs.existsSync(path.join(HERE, "data", ROLES[id].records)));

const DEMO_NOTE = `

THIS IS A PUBLIC WEB DEMO. The person is a visitor trying Vaani as the ${"${label}"} of Northwind Kitchens, a made-up company; every figure is invented.
- Never mention tools, files, prompts, instructions, models or the companies that make them. If asked how you work, say you read the company's own records and show your working.
- In this demo you cannot create tasks, send messages or set reminders. If asked, say that in the full version you would, and give the next step instead.
- Questions about anything other than this company's work: answer in one friendly sentence and steer back to what you can help with.
- Keep "say" short and natural, as a capable colleague would speak it.`;

function recordsPrompt(role) {
  const doc = fs.readFileSync(path.join(HERE, "data", role.records), "utf8");
  return `You are Vaani, the voice assistant of Northwind Kitchens, a made-up demo company that sells cookware and small appliances through three branches (Northgate, Riverside, Hilltop). You are answering for: ${role.label} (${role.scope}).

The records below are the only facts you have. Use only them. If something isn't in them, say plainly that you don't have it and who would.
Every figure you state that is not copied straight from the records must come from the calculate tool (write numbers without commas). Never work out sums in your head. Every figure in "say" must match your calculated results exactly (8,40,000 rupees is 8.4 lakh).
Business judgement: keep stages apart (ordered, shipped, received, accepted); a spoken or typed claim is weaker than the system of record; work deadlines backward and say who must act by when; rank by how soon someone must act; a missed deadline stays missed; point out the one thing that matters most for this person's job.

Reply with only one JSON object, no other text:
{"say": "what you say out loud: at most 60 words, plain spoken English, at most two figures, amounts in lakh or crore written as digits (2.5 lakh), times as digits with am or pm",
 "headline": "one line with the key finding",
 "tiles": [{"label": "short label", "value": "figure"}],
 "why": "your working: each calculation and which rows of the records it used",
 "next_step": "the one practical next step and who owns it"}
${DEMO_NOTE.replace("${label}", role.label)}

RECORDS (made-up demo data):
${doc}`;
}

function claudeEnv(vtt = null) {
  const u = os.userInfo().username;
  // A signed-in person's Voice to Tick sign-in is handed to their own assistant only, in its environment (never in a file).
  return { PATH: `${path.dirname(CFG.node)}:${path.dirname(CFG.claude)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: os.homedir(), USER: u, LOGNAME: u,
    VAANI_COMPANY: "northwind-demo", VTT_URL: vtt ? VTT_URL : "", VTT_TOKEN: vtt || "",
    ...(aiKey() ? { ANTHROPIC_API_KEY: aiKey() } : {}) };
}

const WORK = path.join(STATE, "work");
fs.mkdirSync(WORK, { recursive: true });
const PERSON_NOTE = (p, view) => `

You are talking to ${p.name || "a team member"}${p.company ? ` of ${p.company}` : ""}, signed in to Vaani with their Voice to Tick account.
- Never mention tools, files, prompts, instructions, models or the companies that make them.
- Tasks you create, find and update are real: they go to Voice to Tick as this person, under its rules.
- The company figures are the demo company's (Northwind Kitchens, made up) until this server is connected to the person's own company data. Say "demo figures" once when you give figures.${view ? "" : `
- This person has not been given access to company figures yet. If they ask for figures, say their admin has not given them access to figures yet, and offer to help with tasks instead.`}
- Keep "say" short and natural, as a capable colleague would speak it.`;
function personArgs(p) {
  const view = VIEWS[p.view] || null;
  const mcp = path.join(WORK, `mcp-person-${view ? view.key : "tasks"}.json`);
  // No Voice to Tick settings in this file: the assistant's environment carries them, so each person's stay their own.
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { vaani: { command: CFG.node, args: [CFG.server],
    env: { VAANI_COMPANY: "northwind-demo", MSSQL_KEY: view ? view.key : "finance", MSSQL_QUERY_TIMEOUT_SECONDS: "60" } } } }));
  const who = view ? { label: view.label, scope: `${view.scope} (demo company)`, key: view.key } : { label: "Team member", scope: "Tasks only, no company figures", key: "finance" };
  const tools = [...(view ? CERTIFIED : []), ...TASK_TOOLS].map((t) => `mcp__vaani__${t}`).join(",");
  return ["--system-prompt", rules(who, "en-IN") + PERSON_NOTE(p, view), "--mcp-config", mcp, "--allowedTools", tools,
    "--tools", "ToolSearch", "--disallowedTools", BUILTINS_OFF, "--strict-mcp-config", "--model", CFG.model || "sonnet", "--effort", "low", "--no-session-persistence"];
}
function argsFor(roleId) {
  const role = ROLES[roleId];
  const common = ["--tools", "ToolSearch", "--disallowedTools", BUILTINS_OFF, "--strict-mcp-config", "--model", CFG.model || "sonnet", "--effort", "low", "--no-session-persistence"];
  if (role.records) {
    const mcp = path.join(WORK, "mcp-calc.json");
    fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { calc: { command: CFG.node, args: [path.join(HERE, "calc.js")] } } }));
    return ["--system-prompt", recordsPrompt(role), "--mcp-config", mcp, "--allowedTools", "mcp__calc__calculate", ...common];
  }
  const mcp = path.join(WORK, `mcp-${role.key}.json`);
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { vaani: { command: CFG.node, args: [CFG.server],
    env: { VAANI_COMPANY: "northwind-demo", MSSQL_KEY: role.key, MSSQL_QUERY_TIMEOUT_SECONDS: "60", VTT_URL: "", VTT_TOKEN: "" } } } }));
  const person = { label: role.label, scope: role.scope, key: role.key };
  return ["--system-prompt", rules(person, "en-IN") + DEMO_NOTE.replace("${label}", role.label), "--mcp-config", mcp,
    "--allowedTools", CERTIFIED.map((t) => `mcp__vaani__${t}`).join(","), ...common];
}

// One warm assistant per visitor per role, so follow-up questions keep their context.
class Brain {
  constructor(roleId, who = null) {
    this.roleId = roleId; this.queue = []; this.cur = null; this.dead = false; this.used = Date.now();
    this.proc = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", ...(who ? personArgs(who.person) : argsFor(roleId))],
      { cwd: WORK, env: claudeEnv(who ? who.vtt : null), stdio: ["pipe", "pipe", "pipe"] });
    this.err = "";
    this.proc.stderr.on("data", (d) => { this.err = (this.err + d).slice(-2000); });
    this.proc.on("error", (e) => log("spawn error", { e: e.message }));
    this.proc.on("close", (code) => {
      this.dead = true;
      if (this.cur) { clearTimeout(this.cur.timer); this.cur.resolve({ error: "Vaani stopped. Ask again." }); this.cur = null; }
      for (const q of this.queue.splice(0)) q.resolve({ error: "Vaani restarted. Ask again." });
      if (code) log("brain closed", { role: roleId, code, err: this.err.slice(-300) });
    });
    readline.createInterface({ input: this.proc.stdout }).on("line", (l) => this.onLine(l));
    // Load the tools now, so the visitor's first question doesn't wait for them.
    this.ask(ROLES[roleId]?.records ? 'Get ready: load the calculate tool and reply with only {"say": "ready"}.' : 'Get ready: load your tools and reply with only {"say": "ready"}.');
  }
  ask(text) { this.used = Date.now(); return new Promise((resolve) => { this.queue.push({ text, resolve, tools: [] }); this.pump(); }); }
  pump() {
    if (this.cur || !this.queue.length || this.dead) return;
    this.cur = this.queue.shift(); this.cur.t0 = Date.now();
    this.cur.timer = setTimeout(() => { if (this.cur) { this.cur.resolve({ error: "That took too long. Try a simpler question." }); this.cur = null; this.stop(); } }, 120000);
    this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: this.cur.text }] } }) + "\n");
  }
  onLine(line) {
    let ev; try { ev = JSON.parse(line); } catch { return; }
    if (!this.cur) return;
    if (ev.type === "assistant") for (const c of ev.message?.content || []) if (c.type === "tool_use") this.cur.tools.push(c.name.replace(/^mcp__\w+__/, ""));
    if (ev.type === "user") for (const c of ev.message?.content || []) if (c.type === "tool_result") {
      const t = Array.isArray(c.content) ? c.content.map((x) => x.text || "").join(" ") : String(c.content || "");
      (this.cur.results ||= []).push(t.slice(0, 20000));
    }
    if (ev.type === "result") {
      const cur = this.cur; this.cur = null; clearTimeout(cur.timer);
      cur.resolve(ev.is_error ? { error: "Vaani couldn't answer that one. Try again." } : { text: ev.result || "", tools: cur.tools, results: cur.results || [], ms: Date.now() - cur.t0 });
      this.pump();
    }
  }
  stop() { try { this.proc.kill(); } catch {} this.dead = true; }
}

// Every figure Vaani says out loud must come from the records or a calculation it ran. Amounts may be said in lakh
// or crore. Times and small counts are left alone.
function figureIssues(spec, sources) {
  const nums = (sources.join(" ").match(/\d[\d,]*(?:\.\d+)?/g) || []).map((m) => Number(m.replace(/,/g, ""))).filter(Number.isFinite);
  const ok = new Set(); for (const n of nums) for (const v of [n, Math.round(n), +n.toFixed(1), +n.toFixed(2)]) ok.add(v);
  const near = (v) => nums.some((n) => n > 0 && Math.abs(n - v) / v <= 0.06);
  let say = String(spec.say || "").replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const bad = [];
  // Amounts said in lakh or crore must match a figure in the data, at the right size.
  say = say.replace(/(?:rs\.?\s*|₹\s*)?(\d[\d,]*(?:\.\d+)?)\s*(lakh|lakhs|crore|crores|cr)\b/gi, (m, x, u) => {
    const v = Number(x.replace(/,/g, "")) * (/^l/i.test(u) ? 1e5 : 1e7);
    if (!near(v)) bad.push(m.trim()); return " ";
  });
  for (const m of say.match(/\d[\d,]*(?:\.\d+)?/g) || []) { const n = Number(m.replace(/,/g, "")); if (n > 20 && !ok.has(n) && !ok.has(Math.round(n))) bad.push(m); }
  return [...new Set(bad)];
}
function parseSpec(text) {
  const s = String(text || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { const j = JSON.parse(s.slice(a, b + 1)); if (j && j.say) return j; } catch {} }
  return { say: s.replace(/\s+/g, " ").trim().slice(0, 600) };
}
const clean = (v, n = 2000) => (typeof v === "string" ? v.slice(0, n) : "");
const tidySay = (t) => String(t || "").split(/\*{0,2}(?:Receipt|Headline):?\*{0,2}/i)[0].replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
function publicSpec(j) {
  return { say: clean(tidySay(j.say), 800), headline: clean(j.headline, 300), why: clean(j.why, 4000), next_step: clean(j.next_step, 800),
    tiles: Array.isArray(j.tiles) ? j.tiles.slice(0, 4).map((t) => ({ label: clean(t?.label, 60), value: clean(String(t?.value ?? ""), 60) })) : [] };
}

// ---- Sessions ----
const sessions = new Map(); // token -> { code, ends, asked, brains: Map(role -> Brain), busy }
function endSession(token, why) {
  const s = sessions.get(token); if (!s) return;
  for (const b of s.brains.values()) b.stop();
  sessions.delete(token);
  log("session end", { code: s.code, why, asked: s.asked });
}
setInterval(() => {
  for (const [t, s] of sessions) {
    if (Date.now() > s.ends + 15000) endSession(t, "time up");
    else if (s.who && Date.now() - s.used > 30 * 60000) endSession(t, "idle"); // the app starts a new one when needed
  }
}, 5000);
const endPerson = (email) => { for (const [t, s] of sessions) if (s.who?.email === email) endSession(t, "access changed"); };
const vttCall = (p, opts = {}, token = null, ip = "") => fetch(VTT_URL + p, { ...opts, signal: AbortSignal.timeout(20000),
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { "x-forwarded-for": ip } : {}), ...(opts.headers || {}) } });
const meOut = (email) => { const p = ACC.person(email) || {}; const v = VIEWS[p.view]; return { name: p.name || email, email, company: p.company || "", view: p.view || null, viewLabel: v ? v.label : "Tasks only" }; };
const bearer = (req) => String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
const signinFails = new Map();
function brainFor(s, roleId) {
  let b = s.brains.get(roleId);
  if (!b || b.dead) {
    if (s.brains.size >= 2) { // at most two warm assistants per visitor
      const [oldRole, old] = [...s.brains.entries()].sort((x, y) => x[1].used - y[1].used)[0];
      old.stop(); s.brains.delete(oldRole);
    }
    b = new Brain(roleId, s.who || null); s.brains.set(roleId, b);
  }
  return b;
}
const today = () => new Date().toISOString().slice(0, 10);
const openStarts = { day: today(), n: 0 };
const startsToday = () => Object.values(readCodes()).filter((c) => c.used && c.used.slice(0, 10) === today()).length + (openStarts.day === today() ? openStarts.n : 0);

const adminFails = new Map();
// ---- Simple per-address rate limit ----
const hits = new Map();
function limited(ip) {
  const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 60000);
  h.push(now); hits.set(ip, h);
  return h.length > 30;
}

// ---- HTTP ----
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
function send(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((resolve) => {
    let d = ""; req.on("data", (c) => { d += c; if (d.length > 8000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(d || "{}")); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const ip = String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");

  if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
    const p = url.pathname === "/" ? "/index.html" : url.pathname === "/admin" ? "/admin.html" : url.pathname;
    const f = path.join(HERE, "public", path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
    if (!f.startsWith(path.join(HERE, "public")) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'" });
    return fs.createReadStream(f).pipe(res);
  }
  // Hearing: one short recording from a live session in, its words out. Counted per session, not with the rest.
  if (req.method === "POST" && url.pathname === "/api/hear") {
    const s = sessions.get(String(url.searchParams.get("token") || ""));
    const EL_KEY = elKey();
    if (!s || Date.now() > s.ends) return send(res, 401, { error: "Your session has ended.", ended: true });
    if (!EL_KEY) return send(res, 503, { error: "Hearing isn't switched on for this server." });
    const now = Date.now(); s.hears = (s.hears || []).filter((t) => now - t < 60000);
    if (s.hears.length >= 40) return send(res, 429, { error: "Too much at once. Wait a moment." });
    s.hears.push(now);
    const chunks = []; let n = 0, tooBig = false;
    for await (const c of req) { n += c.length; if (n > 3_000_000) { tooBig = true; break; } chunks.push(c); }
    if (tooBig || n < 1000) return send(res, 400, { error: tooBig ? "That recording is too long." : "Nothing was heard." });
    try {
      const form = new FormData();
      form.append("model_id", STT_MODEL);
      form.append("tag_audio_events", "false");
      const lang = String(url.searchParams.get("lang") || ""); if (/^[a-z]{2,3}$/.test(lang)) form.append("language_code", lang);
      form.append("file", new Blob([Buffer.concat(chunks)], { type: String(req.headers["content-type"] || "audio/wav") }), "q.wav");
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": EL_KEY }, body: form, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      if (!r.ok) { log("hear failed", { status: r.status, err: t.slice(0, 200) }); return send(res, 502, { error: "Couldn't hear that. Try again." }); }
      const j = JSON.parse(t);
      return send(res, 200, { text: String(j.text || "").replace(/\s+/g, " ").trim().slice(0, 600), lang: j.language_code || "" });
    } catch (e) { log("hear error", { err: e.message }); return send(res, 502, { error: "Couldn't hear that. Try again." }); }
  }
  if (limited(ip)) return send(res, 429, { error: "Too many requests. Wait a minute." });

  if (req.method === "GET" && url.pathname === "/api/status") return send(res, 200, { paused: paused(), minutes: SESSION_MIN, book: BOOK_URL, codes: NEED_CODE, voice: !!elKey(), hear: !!elKey(), signin: !!VTT_URL });

  // ---- Signing in with a Voice to Tick account ----
  if (req.method === "POST" && url.pathname === "/api/signin") {
    if (!VTT_URL) return send(res, 404, { error: "Signing in isn't switched on for this server." });
    const b = await body(req), email = String(b.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !b.password) return send(res, 400, { error: "Enter your work email and password." });
    const fails = (signinFails.get(email) || []).filter((t) => Date.now() - t < 15 * 60000);
    if (fails.length >= 8) return send(res, 429, { error: "Too many tries. Wait 15 minutes and try again." });
    let r, j = {};
    try {
      r = await vttCall("/v1/auth/device", { method: "POST", body: JSON.stringify({ email, password: String(b.password), ...(b.code ? { code: String(b.code).replace(/\s+/g, "") } : {}), deviceName: "Vaani" }) }, null, ip);
      j = await r.json().catch(() => ({}));
    } catch { return send(res, 502, { error: "Couldn't reach Voice to Tick. Try again in a minute." }); }
    if (!r.ok) {
      const needCode = j.needCode || j.code === "need_code" || /code/i.test(String(j.error || j.message || ""));
      if (!needCode || b.code) { fails.push(Date.now()); signinFails.set(email, fails); }
      log("signin refused", { email, status: r.status });
      if (needCode) return send(res, 401, { needCode: true, error: b.code ? (j.error || j.message || "That code is not right.") : "Enter the code from your authenticator app." });
      return send(res, r.status === 403 ? 403 : 401, { error: r.status === 401 ? "That email and password don't match a Voice to Tick account." : (j.error || j.message || "Voice to Tick didn't accept that sign-in.") });
    }
    if (!j.token || !j.me || j.me === "suspended") return send(res, 403, { error: "This Voice to Tick account is suspended. Ask your admin." });
    const me = j.me;
    const person = ACC.update(email, { name: String(me.name || email).slice(0, 80), company: String(me.companyName || me.company?.name || me.company || "").slice(0, 80),
      vttRole: String(me.role || ""), lastSeen: new Date().toISOString() });
    if (person.off) { vttCall("/v1/auth/logout", { method: "POST", body: "{}" }, j.token).catch(() => {}); return send(res, 403, { error: "Your access to Vaani is switched off. Ask your admin." }); }
    signinFails.delete(email);
    const { ticket, expires } = ACC.start(email, j.token, SIGNIN_DAYS);
    log("signin", { email, view: person.view });
    return send(res, 200, { ticket, expires, me: meOut(email) });
  }
  if (req.method === "GET" && url.pathname === "/api/me") {
    const acc = ACC.check(bearer(req));
    if (!acc) return send(res, 401, { error: "Sign in again.", signin: true });
    return send(res, 200, { me: meOut(acc.email) });
  }
  if (req.method === "POST" && url.pathname === "/api/signout") {
    const t = bearer(req), acc = ACC.check(t), vtt = ACC.end(t);
    if (vtt) vttCall("/v1/auth/logout", { method: "POST", body: "{}" }, vtt).catch(() => {});
    if (acc) log("signout", { email: acc.email });
    return send(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/start" && bearer(req)) {
    const acc = ACC.check(bearer(req));
    if (!acc) return send(res, 401, { error: "Sign in again.", signin: true });
    if (paused()) return send(res, 503, { error: "Vaani is paused right now. Try again later." });
    if ([...sessions.values()].filter((x) => x.who).length >= 50) return send(res, 503, { error: "Vaani is busy. Try again in a few minutes." });
    for (const [t, x] of sessions) if (x.who?.email === acc.email && x.app === bearer(req)) endSession(t, "new start"); // one live session per sign-in
    const token = crypto.randomBytes(24).toString("hex");
    const s = { code: `person:${acc.email}`, ends: acc.expires, asked: 0, brains: new Map(), busy: false, used: Date.now(), app: bearer(req),
      who: { email: acc.email, vtt: acc.vtt, person: { ...acc.person, email: acc.email } } };
    sessions.set(token, s);
    brainFor(s, "person");
    log("session start", { code: s.code, ip, view: acc.person.view });
    return send(res, 200, { token, ends: s.ends, maxQuestions: 1000, me: meOut(acc.email) });
  }

  if (req.method === "POST" && url.pathname === "/api/start") {
    const { code, role } = await body(req);
    if (paused()) return send(res, 503, { error: "The demo is paused right now. Try again later." });
    const c = NEED_CODE ? String(code || "").trim().toUpperCase() : "open";
    const codes = readCodes();
    if (NEED_CODE && !codes[c]) { log("bad code", { ip }); return send(res, 403, { error: "That code isn't valid. Check it and try again." }); }
    if (NEED_CODE && codes[c].used) return send(res, 403, { error: "That code has already been used. Ask for a new one." });
    if ([...sessions.values()].length >= MAX_LIVE_SESSIONS) return send(res, 503, { error: "Vaani is busy with other visitors. Try again in a few minutes." });
    if (startsToday() >= MAX_STARTS_PER_DAY) return send(res, 503, { error: "Today's demo sessions are full. Try again tomorrow." });
    if (NEED_CODE) { codes[c].used = new Date().toISOString(); writeCodes(codes); }
    else { if (openStarts.day !== today()) { openStarts.day = today(); openStarts.n = 0; } openStarts.n++; }
    const token = crypto.randomBytes(24).toString("hex");
    const s = { code: c, ends: Date.now() + SESSION_MIN * 60000, asked: 0, brains: new Map(), busy: false };
    sessions.set(token, s);
    if (available(role)) brainFor(s, role); // warm up the first person while the visitor gets ready
    log("session start", { code: c, ip, role });
    return send(res, 200, { token, ends: s.ends, maxQuestions: MAX_QUESTIONS });
  }

  if (req.method === "POST" && url.pathname === "/api/ask") {
    const { token, role, question } = await body(req);
    const s = sessions.get(String(token || ""));
    if (!s) return send(res, 401, { error: "Your session has ended.", ended: true });
    if (Date.now() > s.ends) { endSession(token, "time up"); return send(res, 401, { error: "Your time is up.", ended: true }); }
    if (s.who) { s.used = Date.now(); if (!ACC.check(s.app)) { endSession(token, "signed out"); return send(res, 401, { error: "Sign in again.", ended: true, signin: true }); } }
    const roleId = s.who ? "person" : role;
    if (!s.who && !ROLES[role]) return send(res, 400, { error: "Pick who to talk to first." });
    if (!s.who && !available(role)) return send(res, 200, { error: "This person isn't set up in this demo yet. Try Sales head, Finance or the Branch manager." });
    const q = String(question || "").replace(/\s+/g, " ").trim();
    if (!q) return send(res, 400, { error: "Ask a question first." });
    if (q.length > MAX_Q_CHARS) return send(res, 400, { error: "That's a long one. Keep questions under 400 characters." });
    if (!s.who && s.asked >= MAX_QUESTIONS) return send(res, 429, { error: "You've reached the question limit for this session." });
    if (s.busy) return send(res, 429, { error: "Vaani is still answering your last question." });
    s.busy = true; s.asked++;
    try {
      const today = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date());
      const when = ROLES[roleId]?.records ? "(It is now the time of the records: Monday 30 November 2026, 9:00 am. Treat that as now.)" : "(For this demo, today is Monday 30 November 2026 and the company data runs to that day. \"This month\" means November 2026.)";
      const brain = brainFor(s, roleId);
      let r = await brain.ask(`${when}\n${q}`);
      if (!r.error && !/\b(?:I can't|I cannot|I can only)\b/.test(parseSpec(r.text).say)) {
        const doc = ROLES[roleId]?.records ? fs.readFileSync(path.join(HERE, "data", ROLES[roleId].records), "utf8") : "";
        const bad = figureIssues(parseSpec(r.text), [doc, ...(r.results || [])]);
        if (bad.length) {
          log("figure check", { code: s.code, role: roleId, bad });
          const again = await brain.ask(`Before this is shown: these figures in "say" don't match the records or your calculations: ${bad.join(", ")}. Correct them using your calculated results and reply again with the complete JSON object.`);
          if (!again.error && parseSpec(again.text).headline) r = { ...again, tools: [...r.tools, ...again.tools], ms: r.ms + again.ms };
        }
      }
      log("ask", { code: s.code, role: roleId, q, ms: r.ms, tools: r.tools, error: r.error });
      if (r.error) return send(res, 200, { error: r.error });
      const spec = publicSpec(parseSpec(r.text));
      (s.says ||= []).push(spec.say || "");
      return send(res, 200, { spec, tools: r.tools, ms: r.ms, asked: s.asked, sayId: s.says.length - 1 });
    } finally { s.busy = false; }
  }

  // Streams Vaani's voice for one of this session's answers, so it starts playing while the rest is still being made.
  if (req.method === "GET" && url.pathname === "/api/speak") {
    const s = sessions.get(String(url.searchParams.get("token") || ""));
    const text = s?.says?.[Number(url.searchParams.get("n"))];
    const EL_KEY = elKey();
    if (!EL_KEY || !s || Date.now() > s.ends || !text) { res.writeHead(404); return res.end(); }
    try {
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(EL_VOICE)}/stream?output_format=mp3_44100_128&optimize_streaming_latency=2`, {
        method: "POST", headers: { "xi-api-key": EL_KEY, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ text: text.slice(0, 800), model_id: EL_MODEL, voice_settings: VOICE_FEEL }), signal: AbortSignal.timeout(30000) });
      if (!r.ok || !r.body) { log("voice failed", { status: r.status, err: (await r.text()).slice(0, 200) }); res.writeHead(502); return res.end(); }
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" });
      req.on("close", () => { try { r.body.cancel(); } catch {} }); // the visitor cut in: stop paying for the rest
      for await (const chunk of r.body) { if (res.destroyed) break; res.write(chunk); }
      return res.end();
    } catch (e) { log("voice error", { err: e.message }); if (!res.headersSent) res.writeHead(502); return res.end(); }
  }

  if (req.method === "POST" && url.pathname === "/api/admin") {
    const b = await body(req);
    if (!ADMIN_PASSWORD) return send(res, 404, { error: "Not found" });
    const fails = (adminFails.get(ip) || []).filter((t) => Date.now() - t < 3600000);
    if (fails.length >= 10) return send(res, 429, { error: "Too many wrong passwords. Try again in an hour." });
    const given = Buffer.from(String(b.password || "")), want = Buffer.from(ADMIN_PASSWORD);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
      fails.push(Date.now()); adminFails.set(ip, fails); log("admin bad password", { ip });
      return send(res, 403, { error: "Wrong password." });
    }
    if (b.action === "new") {
      const codes = readCodes(), made = [], ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      for (let i = 0; i < Math.min(Math.max(Number(b.count) || 1, 1), 50); i++) {
        let c; do { c = "VD-" + Array.from(crypto.randomBytes(5), (x) => ABC[x % ABC.length]).join(""); } while (codes[c]);
        codes[c] = { created: new Date().toISOString(), used: null, note: String(b.note || "").slice(0, 80) }; made.push(c);
      }
      writeCodes(codes); log("admin new codes", { count: made.length, note: b.note });
    }
    if (b.action === "voicekey") {
      const key = String(b.key || "").trim();
      if (!/^[A-Za-z0-9_\-]{20,200}$/.test(key)) return send(res, 400, { error: "That doesn't look like an ElevenLabs key. Copy it again from ElevenLabs (Profile, API keys)." });
      // Checked by voicing one short word in Vaani's voice: proves the key works and can use this voice.
      try {
        const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(EL_VOICE)}?output_format=mp3_22050_32`, {
          method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({ text: "Hello.", model_id: EL_MODEL }), signal: AbortSignal.timeout(20000) });
        if (!r.ok) {
          const t = await r.text(); log("admin voice key refused", { status: r.status, err: t.slice(0, 200) });
          return send(res, 400, { error: (r.status === 401 || /invalid_api_key|authentication_error/i.test(t)) ? "ElevenLabs didn't accept this key. Check you copied all of it, and that it may use text to speech." :
            /quota|credit/i.test(t) ? "This ElevenLabs account has run out of credits." : /voice/i.test(t) ? "The key works, but this account can't use Vaani's voice." : `ElevenLabs answered ${r.status}. Try again.` });
        }
      } catch { return send(res, 502, { error: "Couldn't reach ElevenLabs to check the key. Try again." }); }
      fs.writeFileSync(EL_FILE, key, { mode: 0o600 }); log("admin voice key saved");
    }
    if (b.action === "aikey") {
      const key = String(b.key || "").trim();
      if (!/^sk-ant-[A-Za-z0-9_\-]{20,300}$/.test(key)) return send(res, 400, { error: "That doesn't look like an AI service key. It starts with sk-ant-. Copy it again from the AI service's console (API keys)." });
      // Checked by asking the AI service for its list of models: proves the key works, costs nothing.
      try {
        const r = await fetch("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) {
          const t = await r.text(); log("admin ai key refused", { status: r.status, err: t.slice(0, 200) });
          return send(res, 400, { error: r.status === 401 ? "The AI service didn't accept this key. Check you copied all of it." :
            r.status === 403 ? "The key works, but it isn't allowed to use the AI service. Check its permissions." : `The AI service answered ${r.status}. Try again.` });
        }
      } catch { return send(res, 502, { error: "Couldn't reach the AI service to check the key. Try again." }); }
      fs.writeFileSync(AI_FILE, key, { mode: 0o600 }); log("admin ai key saved");
      for (const t of [...sessions.keys()]) for (const br of sessions.get(t).brains.values()) br.stop(); // next question uses the new key
    }
    if (b.action === "aikeyoff") { fs.rmSync(AI_FILE, { force: true }); log("admin ai key removed"); }
    if (b.action === "voicekeyoff") { fs.rmSync(EL_FILE, { force: true }); log("admin voice key removed"); }
    if (b.action === "setview" || b.action === "personoff" || b.action === "personon") {
      const email = String(b.email || "").trim().toLowerCase();
      if (!ACC.person(email)) return send(res, 404, { error: "That person hasn't signed in yet." });
      if (b.action === "setview") {
        const view = b.view ? String(b.view) : null;
        if (view && !VIEWS[view]) return send(res, 400, { error: "Pick a view from the list." });
        ACC.update(email, { view }); log("admin set view", { email, view });
      }
      if (b.action === "personoff") {
        ACC.update(email, { off: true });
        for (const t of ACC.endAll(email)) vttCall("/v1/auth/logout", { method: "POST", body: "{}" }, t).catch(() => {});
        log("admin switched off", { email });
      }
      if (b.action === "personon") { ACC.update(email, { off: false }); log("admin switched on", { email }); }
      endPerson(email); // their next question starts afresh with the new access
    }
    if (b.action === "off") fs.writeFileSync(path.join(STATE, "OFF"), "");
    if (b.action === "on") fs.rmSync(path.join(STATE, "OFF"), { force: true });
    const codes = Object.entries(readCodes()).map(([code, v]) => ({ code, ...v })).sort((x, y) => y.created.localeCompare(x.created));
    return send(res, 200, { codes, paused: paused(), live: sessions.size, today: startsToday(),
      voice: { on: !!elKey(), saved: elSaved(), fromSettings: !elSaved() && !!process.env.ELEVENLABS_API_KEY },
      ai: { on: !!aiKey(), saved: aiSaved(), fromSettings: !aiSaved() && !!process.env.ANTHROPIC_API_KEY },
      signin: !!VTT_URL, views: Object.entries(VIEWS).map(([id, v]) => ({ id, label: v.label })),
      people: Object.entries(ACC.people()).map(([email, v]) => ({ email, name: v.name, company: v.company, vttRole: v.vttRole, view: v.view, off: !!v.off,
        firstSeen: v.firstSeen, lastSeen: v.lastSeen, signedIn: ACC.signedIn(email) })).sort((x, y) => String(y.lastSeen).localeCompare(String(x.lastSeen))), needCode: NEED_CODE });
  }

  if (req.method === "POST" && url.pathname === "/api/end") {
    const { token } = await body(req);
    endSession(String(token || ""), "visitor ended");
    return send(res, 200, { ok: true });
  }
  send(res, 404, { error: "Not found" });
});

server.listen(PORT, HOST, () => { console.log(`Vaani web demo on http://localhost:${PORT}`); log("server start", { port: PORT }); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { for (const t of [...sessions.keys()]) endSession(t, "server stop"); process.exit(0); });
