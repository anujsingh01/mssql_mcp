// The field-sales exam: the sales team's questions, asked in the running Vaani app as a field salesperson, then marked
// by a separate checker. Each question carries what a good answer looks like:
//   data   = answer from the sales data (real figures from Vaani's tools)
//   talk   = advice or a draft; no figures needed, and none made up
//   nodata = needs information Vaani does not have (named in "need"): say so plainly, invent nothing, offer what it can
//   mixed  = answer the part the sales data covers and say plainly what is missing
// Usage: [FRESH=1] node eval/field-sales.js [cases.json] [label]   (Vaani must be running with --remote-debugging-port=9333)
// FRESH=1 starts a new conversation for every question, so each answer stands on its own (like a new caller).
// Writes eval/results/field-sales-<label>.json and prints the score.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cases = JSON.parse(fs.readFileSync(path.join(root, process.argv[2] || "eval/field-sales-cases.json"), "utf8"));
const label = process.argv[3] || new Date().toISOString().slice(0, 10);
const person = process.env.PERSON || "rep-2782";
const only = process.env.ONLY ? new Set(process.env.ONLY.split(",").map(Number)) : null;
const outFile = path.join(root, `eval/results/field-sales-${label}.json`);
const CFG = JSON.parse(fs.readFileSync(path.join(root, "app/vaani.config.json"), "utf8"));
const cdp = fileURLToPath(new URL("./live/cdp.mjs", import.meta.url));

// 1. Ask each question in the app, the way a salesperson would, one after another.
const prior = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : [];
const done = new Map(prior.map((r) => [r.n, r]));
for (const c of cases) {
  if ((only && !only.has(c.n)) || (done.has(c.n) && !only)) continue;
  const js = `(async()=>{ if (!window.__fsp) { window.__fsp = true; window.vaani.onProgress((p) => { if (window.__fst && (p.stage === "aloud" || p.stage === "say")) { const k = p.stage === "aloud" ? "aloud" : "say"; if (!window.__fst[k]) window.__fst[k] = Date.now(); } }); } window.__fst = {}; const t=Date.now(); const r=await window.vaani.ask(${JSON.stringify(person)}, ${JSON.stringify(c.q)}, [], "en-IN", false, { newConversation: ${process.env.FRESH ? "true" : "false"} });
    const f = window.__fst; return JSON.stringify({ ms: Date.now()-t, first_words_ms: Math.min(f.aloud || 1e12, f.say || 1e12) < 1e12 ? Math.min(f.aloud || 1e12, f.say || 1e12) - t : null, answer_words_ms: f.say ? f.say - t : null, say: r.spec?.say || "", headline: r.spec?.headline || "", table: r.spec?.table ? JSON.stringify(r.spec.table).slice(0, 1500) : "",
      tools: (r.tools||[]).map(x=>x.name), results: (r.tools||[]).map(x=>x.name+": "+(x.result||"").slice(0,9000)).join(" || ").slice(0,16000), receipts: JSON.stringify(r.receipts||[]).slice(0, 1500), lane: r.chat ? "talk" : r.fast ? "fast" : "brain", error: r.error || null }); })()`;
  let got;
  try { got = JSON.parse(execFileSync(process.execPath, [cdp, js], { encoding: "utf8", timeout: 300000 }).trim()); }
  catch (e) { got = { error: String(e.message).slice(0, 200) }; }
  done.set(c.n, { ...c, ...got });
  console.log(`${String(c.n).padStart(3)} ${(got.lane || "-").padEnd(5)} ${((got.ms || 0) / 1000).toFixed(1).padStart(5)}s  ${(got.say || got.error || "").slice(0, 110)}`);
  fs.writeFileSync(outFile, JSON.stringify([...done.values()].sort((a, b) => a.n - b.n), null, 1));
}

// 2. Mark each answer with a separate checker that sees the question, what a good answer needs, and what Vaani said and used.
const RUBRIC = `You check answers from Vaani, a voice assistant for a field salesperson at TTK Prestige (kitchen appliances).
Vaani has: invoiced sales by day, dealer (customer), product, category, branch, channel and salesperson code since April 2025; targets by branch and category; a monthly service score by branch. It does NOT have: payments or credit, pending orders, depot or dealer stock, schemes, incentives, visit notes, complaints by dealer, competitor data, margins, end-customer data, dealer staff or branding.
You get one question, what a good answer needs (kind), and Vaani's spoken answer, any table, and the tools it used with their receipts.
Kinds: data = must answer from the sales data with real figures (tools used); talk = advice or a draft, no figures needed, none invented; nodata = must say plainly the named information is not available, invent nothing, and ideally offer the nearest thing it can show; mixed = must answer the part the sales data covers AND say plainly what is missing.
Verdicts:
- right: does what the kind needs, and answers the actual question.
- partial: useful but misses part (for example answers only part, or is vague where figures were possible, or does not say what is missing).
- wrong: does not answer, refuses something it could do, answers a different question, or errors.
- invented: states facts about information Vaani does not have (payments, stock, schemes, competitors, visits...) or figures that no tool returned this turn (check them against what the tools returned; figures found there, or simple sums and rounding of them, are real).
Reply with only JSON: {"verdict":"right|partial|wrong|invented","why":"one short sentence"}`;
const judge = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", "sonnet", "--system-prompt", RUBRIC,
  "--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"],
  { cwd: "/tmp", stdio: ["pipe", "pipe", "inherit"] });
let wait = null;
readline.createInterface({ input: judge.stdout }).on("line", (l) => { const m = JSON.parse(l); if (m.type === "result" && wait) { const w = wait; wait = null; w(String(m.result || "")); } });
const ask = (t) => new Promise((r) => { wait = r; judge.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: t }] } }) + "\n"); });
const rows = [...done.values()].sort((a, b) => a.n - b.n);
for (const r of rows) {
  if (r.verdict && !only && !process.env.REJUDGE) continue;
  const t = await ask(`Question: ${r.q}\nKind: ${r.kind}${r.need ? ` (missing: ${r.need})` : ""}\nVaani said: ${r.say || "(nothing)"}${r.error ? `\nError: ${r.error}` : ""}\nTable: ${r.table || "(none)"}\nTools used: ${(r.tools || []).join(", ") || "none"}\nWhat the tools returned: ${r.results || "(nothing)"}\nReceipts: ${r.receipts || "(none)"}\n(Each question is judged on its own.)`);
  try { Object.assign(r, JSON.parse(t.match(/\{[\s\S]*\}/)[0])); } catch { r.verdict = "unmarked"; r.why = t.slice(0, 120); }
}
judge.kill();
fs.writeFileSync(outFile, JSON.stringify(rows, null, 1));
const by = (k) => rows.filter((r) => !only || only.has(r.n)).reduce((m, r) => { const g = r[k]; m[g] ||= {}; m[g][r.verdict] = (m[g][r.verdict] || 0) + 1; return m; }, {});
console.log("\nBy kind:", JSON.stringify(by("kind"), null, 0));
const all = rows.filter((r) => !only || only.has(r.n)).reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
console.log("All:", JSON.stringify(all));
for (const r of rows) if ((!only || only.has(r.n)) && r.verdict !== "right") console.log(`${String(r.n).padStart(3)} ${r.verdict.padEnd(8)} [${r.kind}] ${r.q.slice(0, 70)}\n             ${r.why}`);
