// Watch a model work, live, step by step: what it thinks, which data it asks for, what comes back, what it says.
//   node eval/watch.js            -> asks which model and which role, then takes questions
// Models: Llama on this Mac (Ollama), Claude (through Claude Code), or a rented/in-house server (VAANI_LLM_URL, VAANI_LLM_KEY).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createAgent } from "../brain/agent.js";
import { openAiCompatible } from "../brain/providers.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { rules, LANG_NAMES } = createRequire(import.meta.url)("../brain/rules.cjs");
const pack = createRequire(import.meta.url)("../src/company.cjs");
const KEYS = pack.json("keys.json");
const STATE = path.join(os.tmpdir(), `vaani-watch-projects-${process.pid}.json`); // demo project changes stay in a throwaway file
const ENV = { VAANI_COMPANY: pack.id, VAANI_PROJECTS_STATE: STATE, MSSQL_QUERY_TIMEOUT_SECONDS: "240" };
const C = { dim: "\x1b[2m", b: "\x1b[1m", blue: "\x1b[34m", green: "\x1b[32m", yellow: "\x1b[33m", red: "\x1b[31m", cyan: "\x1b[36m", off: "\x1b[0m" };
const say = (icon, color, text) => console.log(`${color}${icon}  ${text}${C.off}`);
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const NAMES = { sales_summary: "sales summary", why_did_it_move: "why sales moved", branch_rank: "branch ranking", top_list: "top list", lost_customers: "lost customers", sales_trend: "sales trend", month_end_forecast: "month-end forecast", target_progress: "target progress", stock_summary: "stock summary", stock_cover: "stock cover", internal_transfers: "internal transfers", service_scorecard: "service scorecard", watchdog: "watchdog", project_evidence: "project evidence", find_project_member: "project member search", create_project_task: "create project task", project_tasks: "project tasks", reassign_project_task: "reassign project task", find_people: "people search", create_task: "create task", find_tasks: "task search", add_task_note: "task note", update_task: "task update" };
const asked = (args) => { const e = Object.entries(args || {}); return e.length ? e.map(([k, v]) => `${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.join(", ") : v && typeof v === "object" ? JSON.stringify(v) : v === "" ? "(empty)" : v}`).join(" · ") : "no details"; };
// What came back from the data, in one or two plain lines.
function cameBack(text) {
  if (/Input validation error|MCP error/.test(text)) return `${C.red}Refused: it filled in the request wrongly (${(String(text).match(/Invalid[^:]*: (.*)$/m) || [, "details not accepted"])[1].slice(0, 90)})`;
  let j; try { j = JSON.parse(text); } catch { return String(text).slice(0, 160); }
  if (j.blocked) return `${C.red}Blocked by the key: ${j.reason || "not allowed for this person"}`;
  if (j.error) return `${C.red}Error: ${String(j.error).slice(0, 140)}`;
  const a = j.answer ?? j.data ?? j;
  if (Array.isArray(a)) { const first = a[0] || {}; const label = first.name || first.product || first.branch || first.title || first.customer || Object.values(first)[0]; return `${a.length} rows${label ? `, first: ${String(label).slice(0, 60)}` : ""}`; }
  if (a && typeof a === "object") return Object.entries(a).slice(0, 3).map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v).slice(0, 70) : v}`).join(" · ");
  return String(a).slice(0, 160);
}
const spoken = (t) => { const m = String(t).match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/); if (m) { try { return JSON.parse(`"${m[1]}"`); } catch {} } return String(t).trim(); };
const today = () => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date());

// ---------- Llama or a server, through Vaani's own controller ----------
async function ownModel(key, provider) {
  const agent = await createAgent({ keyId: key, provider, system: rules({ label: KEYS[key].label, scope: KEYS[key].note || "" }, null), env: ENV });
  return {
    async ask(q) {
      const t0 = Date.now(); let n = 0;
      const r = await agent.ask(q, { onStep: (s) => {
        if (s.type === "thinking") say("🧠", C.dim, n++ ? "Reading the data and deciding what next…" : "Thinking about the question…");
        if (s.type === "thought" && s.toolCalls.length) say("  ", C.dim, `(decided in ${secs(s.ms)})`);
        if (s.type === "thought" && !s.toolCalls.length) say("  ", C.dim, `(wrote the answer in ${secs(s.ms)}${n === 1 ? ", without looking up any data" : ""})`);
        if (s.type === "tool") say("🔎", C.blue, `Asked for ${C.b}${NAMES[s.name] || s.name}${C.off}${C.blue}: ${asked(s.args)}`);
        if (s.type === "result") say("📦", C.cyan, s.known ? `Data came back in ${secs(s.ms)}: ${cameBack(s.content)}` : `${C.red}There is no tool called "${s.name}". It made that up.`);
      } });
      return { text: r.text, error: r.error, ms: Date.now() - t0 };
    },
    close: () => agent.close(),
  };
}

// ---------- Claude, through Claude Code (today's Vaani brain) ----------
function claudeModel(key) {
  const mcp = path.join(os.tmpdir(), `vaani-watch-mcp-${key}.json`);
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { prestige: { command: process.execPath, args: [path.join(root, "src/server.js")], env: { ...ENV, MSSQL_KEY: key } } } }));
  return {
    ask: (q) => new Promise((resolve) => {
      const t0 = Date.now(); let last = t0, text = "", error = null; const started = {};
      say("🧠", C.dim, "Thinking about the question…");
      const p = spawn("claude", ["-p", q, "--system-prompt", rules({ label: KEYS[key].label, scope: KEYS[key].note || "" }, null), "--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite",
        "--mcp-config", mcp, "--strict-mcp-config", "--allowedTools", "mcp__prestige", "--model", "sonnet", "--effort", "low", "--no-session-persistence", "--output-format", "stream-json", "--verbose"],
        { cwd: os.tmpdir(), stdio: ["ignore", "pipe", "pipe"] });
      readline.createInterface({ input: p.stdout }).on("line", (l) => {
        let m; try { m = JSON.parse(l); } catch { return; }
        if (m.type === "assistant") for (const b of m.message?.content || []) if (b.type === "tool_use" && b.name.startsWith("mcp__prestige__")) {
          const name = b.name.replace("mcp__prestige__", ""); say("  ", C.dim, `(decided in ${secs(Date.now() - last)})`);
          say("🔎", C.blue, `Asked for ${C.b}${NAMES[name] || name}${C.off}${C.blue}: ${asked(b.input)}`); started[b.id] = Date.now();
        }
        if (m.type === "user") for (const b of m.message?.content || []) if (b.type === "tool_result") {
          const t = Array.isArray(b.content) ? b.content.map((x) => x.text || "").join("") : String(b.content || "");
          say("📦", C.cyan, `Data came back in ${secs(Date.now() - (started[b.tool_use_id] || last))}: ${cameBack(t)}`); last = Date.now();
          say("🧠", C.dim, "Reading the data and deciding what next…");
        }
        if (m.type === "result") { text = String(m.result || ""); if (m.is_error) error = text; }
      });
      p.on("close", () => resolve({ text, error, ms: Date.now() - t0 }));
    }),
    close: () => {},
  };
}

// ---------- the conversation ----------
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const pick = async (title, options) => {
  console.log(`\n${C.b}${title}${C.off}`); options.forEach((o, i) => console.log(`  ${i + 1}. ${o.label}`));
  const n = Number((await rl.question("Type a number and press Return: ")).trim());
  return options[n - 1] || options[0];
};
console.log(`${C.b}Watch a model work${C.off}  ${C.dim}(every step is shown as it happens; nothing here changes real data)${C.off}`);
const models = [{ id: "llama", label: "Llama 3.1 8B, the free model on this Mac" }, { id: "claude", label: "Claude, today's Vaani brain" }];
if (process.env.VAANI_LLM_URL) models.push({ id: "server", label: `Our own model on the server (${process.env.VAANI_LLM_MODEL || "first model"})` });
let model = await pick("Which model do you want to watch?", models);
let role = await pick("Answer as which person?", Object.entries(KEYS).map(([id, k]) => ({ id, label: k.label })));
let brain;
async function start() {
  if (brain) await brain.close();
  brain = model.id === "claude" ? claudeModel(role.id)
    : model.id === "server" ? await ownModel(role.id, openAiCompatible({ baseUrl: process.env.VAANI_LLM_URL, apiKey: process.env.VAANI_LLM_KEY, model: process.env.VAANI_LLM_MODEL, extraBody: { chat_template_kwargs: { enable_thinking: false } } }))
    : await ownModel(role.id, openAiCompatible({ model: "llama3.1:latest" }));
  console.log(`\n${C.green}Ready: ${model.label}, answering as ${role.label}.${C.off}\n${C.dim}Type a question and press Return. Type "change" to pick another model or person, or "quit" to finish.${C.off}`);
}
await start();
for (;;) {
  const q = (await rl.question(`\n${C.b}You: ${C.off}`)).trim();
  if (!q) continue;
  if (/^(quit|exit|bye)$/i.test(q)) break;
  if (/^change$/i.test(q)) { model = await pick("Which model?", models); role = await pick("Which person?", Object.entries(KEYS).map(([id, k]) => ({ id, label: k.label }))); await start(); continue; }
  const r = await brain.ask(`[Answer in ${LANG_NAMES["en-IN"]}] [Today is ${today()}] ${q}`);
  if (r.error) say("⚠️", C.red, `It failed: ${String(r.error).slice(0, 200)}`);
  else say("💬", C.green, `${C.b}Answer${C.off}${C.green} (total ${secs(r.ms)}): ${spoken(r.text) || "(no answer)"}`);
}
if (brain) await brain.close();
fs.rmSync(STATE, { force: true });
rl.close(); process.exit(0);
