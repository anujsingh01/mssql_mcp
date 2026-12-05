// Turns eval/results/real-voices-*.json into a PDF report (built as a web page and printed by Chrome, so Hindi
// is shaped correctly).  node eval/real-voices-report.js [results.json]   → docs/Vaani-Real-Voices-<date>.pdf
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "eval/results");
const file = process.argv[2] || path.join(dir, fs.readdirSync(dir).filter((f) => /^real-voices-.*\.json$/.test(f)).sort().pop());
const R = JSON.parse(fs.readFileSync(file, "utf8")), rows = R.results;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = rows.length, count = (p) => rows.filter((r) => r.path.startsWith(p)).length;
const secs = rows.map((r) => r.seconds).filter((x) => x != null).sort((a, b) => a - b), median = secs.length ? secs[Math.floor(secs.length / 2)] : null;
const acc = rows.map((r) => r.word_accuracy).filter((x) => x != null), avgAcc = acc.length ? Math.round(acc.reduce((a, b) => a + b, 0) / acc.length) : null;
const people = [...new Set(rows.map((r) => r.person))];
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Vaani with real voices</title><style>
@page { size: A4; margin: 14mm; } body { font: 10.5pt/1.45 -apple-system, "Helvetica Neue", "Kohinoor Devanagari", sans-serif; color: #1d2333; }
h1 { color: #0d2a5c; font-size: 20pt; margin: 0 0 4px; } h2 { color: #0d2a5c; font-size: 13pt; margin: 18px 0 6px; } .sub { color: #5b6275; margin: 0 0 12px; }
.tiles { display: flex; gap: 10px; flex-wrap: wrap; } .tile { background: #f2f1fc; border-radius: 8px; padding: 8px 12px; min-width: 120px; } .tile b { display: block; font-size: 16pt; color: #0d2a5c; }
table { width: 100%; border-collapse: collapse; font-size: 9pt; } th { background: #0d2a5c; color: #fff; text-align: left; padding: 5px; } td { border-bottom: 1px solid #e3e5ee; padding: 5px; vertical-align: top; }
tr:nth-child(even) td { background: #f8f8fd; } .bad { color: #b42318; font-weight: 600; } .ok { color: #1f7a4d; font-weight: 600; } .muted { color: #5b6275; }
</style></head><body>
<h1>Vaani with real voices</h1>
<p class="sub">${n} recordings from ${people.length} ${people.length === 1 ? "person" : "people"} (${esc(people.join(", "))}) · ${esc(R.mode)} · ${new Date(R.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
<div class="tiles">
<div class="tile"><b>${count("instant")}</b>answered instantly</div><div class="tile"><b>${count("AI")}</b>answered by the AI</div>
<div class="tile"><b>${count("failed") + count("no answer")}</b>not answered</div>
${median != null ? `<div class="tile"><b>${median} s</b>typical answer time</div>` : ""}${avgAcc != null ? `<div class="tile"><b>${avgAcc}%</b>of words heard right</div>` : ""}
</div>
${R.skipped?.length ? `<p class="bad">Skipped (WhatsApp voice notes cannot be read on this Mac; please send recorder files): ${esc(R.skipped.join(", "))}</p>` : ""}
<h2>Each recording</h2>
<table><tr><th>Recording</th><th>What they asked</th><th>What Vaani heard</th><th>Words right</th><th>How answered</th><th>Time</th><th>Vaani's answer</th></tr>
${rows.map((r) => `<tr><td>${esc(r.recording)}</td><td>${esc(r.meant) || '<span class="muted">(not given)</span>'}</td><td>${esc(r.heard)}</td>
<td class="${r.word_accuracy == null ? "muted" : r.word_accuracy >= 85 ? "ok" : "bad"}">${r.word_accuracy == null ? "check by eye" : r.word_accuracy + "%"}</td>
<td class="${/failed|no answer/.test(r.path) ? "bad" : ""}">${esc(r.path)}</td><td>${r.seconds ?? "–"}${r.seconds != null ? " s" : ""}</td><td>${esc(r.answer)}</td></tr>`).join("")}
</table>
<h2>How to read this</h2>
<p><b>Words right</b> compares what the person wrote they asked with what Vaani heard; Hindi written in a different script is checked by eye. <b>How answered</b>: instantly (common questions, under a second), after tidy-up (messy wording made clear by a small AI, 2–4 s), by the AI (harder questions, about 10 s), or not answered. <b>Time</b> is from the end of the question to the answer being ready${R.mode.startsWith("played") ? " (Vaani's voice was off during the test; with it on, speaking starts about half a second later)" : ""}. Whether each answer is right should be checked by someone who knows the numbers.</p>
</body></html>`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vaani-report-")), page = path.join(tmp, "report.html");
fs.writeFileSync(page, html);
const out = path.join(root, "docs", `Vaani-Real-Voices-${new Date(R.at).toISOString().slice(0, 10)}${R.mode.startsWith("played") ? "-played" : ""}.pdf`);
execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${out}`, `file://${page}`], { stdio: "ignore", timeout: 60000 });
console.log(`Saved ${out}`);
