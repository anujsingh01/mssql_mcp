// Does Vaani sound like a person? Scores the spoken answers already saved by an exam run (eval/results/field-sales-<label>.json)
// with a separate checker that listens as a salesperson would: 5 = a sharp colleague on the phone, 1 = a bot reading a report.
// Usage: node eval/human-score.js <label> [<label> ...]   → adds "human" and "tells" to each answer and prints the average and
// the most common giveaways.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CFG = JSON.parse(fs.readFileSync(path.join(root, "app/vaani.config.json"), "utf8"));

const RUBRIC = `You listen to spoken answers from a voice assistant used by field salespeople at an Indian kitchen-appliance company. Each answer is heard on a phone, not read. Judge only how it SOUNDS to the listener: would they feel a sharp, warm, experienced colleague answered, or a bot?
Score 1 to 5:
5 = sounds exactly like a capable colleague talking: natural, direct, easy to follow by ear, numbers said the way people say them.
4 = natural, with one small stiff touch.
3 = clearly helpful but noticeably machine-like in places.
2 = reads like a report or a system message.
1 = robotic: jargon, system talk, hard to follow by ear.
Giveaways to look for (name the ones you hear, in a few words each): talks about itself as a system or by name ("Vaani doesn't track", "my data", "the tool", "records show"); report jargon ("year over year", "quartile", "percentile", "YoY", "MTD", "SKU"); numbers hard to say or hear (decimals like 121.6 percent, "8.11 lakh rupees", long lists of figures); stiff refusals ("I can't compute that directly", "that's outside what I track"); every sentence starting the same way; too long for the ear; full formal names repeated; unnecessary hedging or apologies; empty praise ("Great question"); lecture or advice nobody asked for.
The content is checked elsewhere; do not judge whether figures are right.
Reply with only JSON: {"human": 1-5, "tells": ["short giveaway", ...]} (tells empty if none).`;

// Each answer is judged by a fresh checker with no memory of the others, so the score does not drift over a long run.
const ask = (t) => new Promise((r) => {
  const p = spawn(CFG.claude, ["-p", "--model", "sonnet", "--system-prompt", RUBRIC, "--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"], { cwd: "/tmp", stdio: ["pipe", "pipe", "inherit"] });
  let out = ""; p.stdout.on("data", (d) => (out += d)); p.on("close", () => r(out)); p.stdin.end(t);
});

for (const label of process.argv.slice(2)) {
  const file = path.join(root, `eval/results/field-sales-${label}.json`);
  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  const todo = rows.filter((r) => r.say && (!r.human || process.env.REJUDGE));
  const one = async (r) => { const t = await ask(`The salesperson asked: ${r.q}\nThe assistant said (spoken aloud): ${r.say}`);
    try { const j = JSON.parse(t.match(/\{[\s\S]*\}/)[0]); r.human = Number(j.human); r.tells = j.tells || []; } catch { r.human = null; } };
  for (let i = 0; i < todo.length; i += 5) { await Promise.all(todo.slice(i, i + 5).map(one)); fs.writeFileSync(file, JSON.stringify(rows, null, 1)); }
  const scored = rows.filter((r) => r.human);
  const avg = scored.reduce((s, r) => s + r.human, 0) / (scored.length || 1);
  const dist = scored.reduce((m, r) => ((m[r.human] = (m[r.human] || 0) + 1), m), {});
  const tells = {}; for (const r of scored) for (const t of r.tells || []) { const k = t.toLowerCase().slice(0, 50); tells[k] = (tells[k] || 0) + 1; }
  console.log(`\n${label}: ${scored.length} answers, sounds-human average ${avg.toFixed(2)} of 5, spread ${JSON.stringify(dist)}`);
  console.log(Object.entries(tells).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `  ${String(n).padStart(3)}  ${k}`).join("\n"));
}
