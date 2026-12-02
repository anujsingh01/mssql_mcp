// Scores messy, human-style questions: is each one answered instantly with the right meaning, and are the ones that
// need thinking left to the model? "before" = the fast lane on the words as heard; "after" = the same, then the
// tidy-up step (small model) and the fast lane again. Needs the morning copy and a signed-in Claude Code.
// Usage: node eval/human-speech.js   (writes eval/results/human-speech-<date>.json)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
process.env.VAANI_COMPANY ||= "ttk-prestige";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { understand } = await import("../src/fast.js");
const CFG = JSON.parse(fs.readFileSync(path.join(root, "app/vaani.config.json"), "utf8"));
const main = fs.readFileSync(path.join(root, "app/main.js"), "utf8");
const RULES = eval(main.match(/const TIDY_RULES = (`[^`]*`);/)[1]); // the same instructions the app uses
const cases = JSON.parse(fs.readFileSync(path.join(root, process.argv[2] || "eval/human-cases.json"), "utf8"));

const p = spawn(CFG.claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", CFG.tidyModel || "haiku", "--system-prompt", RULES,
  "--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite,MultiEdit", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"],
  { cwd: "/tmp", stdio: ["pipe", "pipe", "inherit"] });
let wait = null, n = 0;
readline.createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); if (m.type === "result" && wait) { const w = wait; wait = null; w(String(m.result || "").trim()); } });
const send = (t) => new Promise((r) => { wait = r; p.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: t }] } }) + "\n"); });
await send("Words: hello");
const clean = async (c) => { if (++n % 20 === 0) {} return send([c.prev ? `Earlier words: ${c.prev}` : "", `Words: ${c.words}`, c.alt ? `Other version: ${c.alt}` : ""].filter(Boolean).join("\n")); };

const fits = (x, e) => x && x.intent === e.intent && ["branch", "region", "channel"].every((k) => (e[k] || null) === (x.filters[k] || null))
  && (!e.period || x.period === e.period) && (!e.months || x.months === e.months) && (!e.measure || x.measure === e.measure) && (!e.worst || x.worst === true);
const judge = (x, e) => (e === "model" ? (x ? "WRONG (answered instantly)" : "ok (left to the model)") : !x ? "slow (left to the model)" : fits(x, e) ? "ok (instant)" : "WRONG meaning");
const out = [];
for (const c of cases) {
  const before = c.prev ? null : understand(c.words);
  let after = before, cleaned = null;
  if (!after) { cleaned = await clean(c); after = understand(cleaned); }
  const r = { ...c, before: judge(before, c.expect), cleaned, after: judge(after, c.expect) };
  out.push(r); console.log(`${r.after.padEnd(28)} ${r.before.padEnd(28)} ${c.prev ? `[${c.prev}] ` : ""}${c.words}${cleaned ? `\n${"".padEnd(58)}→ ${cleaned}` : ""}`);
}
p.kill();
const count = (k, pre) => out.filter((r) => r[k].startsWith(pre)).length;
const sum = (k) => ({ instant_right: count(k, "ok (instant)"), left_to_model_right: count(k, "ok (left"), slow: count(k, "slow"), wrong: count(k, "WRONG") });
const res = { at: new Date().toISOString(), total: out.length, before: sum("before"), after: sum("after"), cases: out };
fs.mkdirSync(path.join(root, "eval/results"), { recursive: true });
fs.writeFileSync(path.join(root, `eval/results/human-speech-${res.at.slice(0, 10)}.json`), JSON.stringify(res, null, 2));
console.log("\nbefore", JSON.stringify(res.before), "\nafter ", JSON.stringify(res.after));
