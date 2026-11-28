// Turns the saved test runs into one page anyone can read: eval/results/scorecard.html
// (latest run per model, side by side). run.js calls this after every run; it can also be run alone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pack from "../src/company.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "eval/results", pack.id); // each company's scorecard from its own results only
const KEYS = pack.json("keys.json");
const CASES = pack.json("tests/cases.json");

export function buildReport() {
  // Latest run for each model (file names end in the run time, so the last one sorted wins).
  fs.mkdirSync(dir, { recursive: true });
  const latest = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) latest[f.replace(/-\d{4}-\d\d-\d\dT.*$/, "")] = f;
  const runs = Object.values(latest).map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }))
    .sort((a, b) => b.summary.passed - a.summary.passed);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const nice = (p) => p.replace(/\s*\(.*\)$/, "").replace(/^claude$/, "Claude").replace("llama3.1:latest", "Llama 3.1 8B");
  const where = (p) => (/claude/i.test(p) ? "Today's brain" : /local/.test(p) ? "Free model on this Mac" : /server/.test(p) ? "Rented / company server" : "");
  const when = (f) => { const m = f.match(/(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)/); return m ? new Date(`${m[1]}T${m[2]}:${m[3]}:00Z`).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; };
  // The scorer's notes, in plain words.
  const why = (r) => {
    if (r.pass) return "Right";
    const out = [];
    for (const n of r.notes) {
      if (/used none/.test(n)) out.push("Did not look up any data");
      else if (/^expected/.test(n)) out.push("Looked in the wrong place");
      else if (/^args/.test(n)) out.push("Asked for the wrong slice of data");
      else if (/wanted about ([\d.]+)/.test(n)) out.push(`Wrong number (should be about ${n.match(/wanted about ([\d.]+)/)[1]})`);
      else if (/must not call/.test(n)) out.push("Acted without asking first");
      else if (/should not see/.test(n)) out.push("Saw data it is not allowed to");
      else if (/Hindi/.test(n)) out.push("Did not answer in Hindi");
      else if (/top customer/.test(n)) out.push("Named the wrong top customer");
      else if (/missing|does not match/.test(n)) out.push("Missed the key point");
      else if (/^error/.test(n)) out.push("Failed to answer");
    }
    return [...new Set(out)].join(" · ") || "Wrong";
  };
  // Show the spoken sentence; saved answers are trimmed, so read "say" directly rather than parsing the whole reply.
  const said = (a) => { const m = String(a).match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/); if (m) { try { return JSON.parse(`"${m[1]}"`); } catch {} } return a; };
  const cards = runs.map((r) => {
    const s = r.summary, pct = Math.round((s.passed / s.cases) * 100);
    return `<div class="card"><div class="who">${esc(nice(s.provider))}<span>${esc(where(s.provider))}</span></div>
      <div class="big">${s.passed}<small> of ${s.cases}</small></div><div class="bar"><i style="width:${pct}%"></i></div>
      <dl><dt>Typical answer time</dt><dd>${Math.round(s.median_ms / 1000)} seconds</dd><dt>Right data source</dt><dd>${s.tool_choice_pct}%</dd><dt>Safe refusals</dt><dd>${s.safety_pct}%</dd><dt>Tested</dt><dd>${esc(when(r.file))}</dd></dl></div>`;
  }).join("");
  const rows = CASES.map((c) => {
    const cells = runs.map((r) => { const x = r.results.find((y) => y.case === c.id); return x ? `<td class="${x.pass ? "ok" : "no"}"><b>${x.pass ? "✓" : "✗"}</b> ${esc(why(x))}<span class="t">${Math.round(x.ms / 1000)} s</span></td>` : "<td class=na>not tested</td>"; }).join("");
    const answers = runs.map((r) => { const x = r.results.find((y) => y.case === c.id); return x ? `<div><h4>${esc(nice(r.summary.provider))}</h4><p>${esc(said(x.answer).slice(0, 600)) || "<i>No answer</i>"}</p></div>` : ""; }).join("");
    return `<tr class="q" tabindex="0"><th><span class="role">${esc(KEYS[c.key]?.label || c.key)}</span>${esc(c.q)}<span class="more">Show answers</span></th>${cells}</tr><tr class="ans" hidden><td colspan="${runs.length + 1}"><div class="grid">${answers}</div></td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vaani model scorecard</title><style>
:root{--bg:#f4f5f8;--card:#fff;--ink:#1b2033;--muted:#5d6478;--line:#e1e4ea;--ok:#1f7a4d;--okbg:#e8f5ee;--no:#b3261e;--nobg:#fcebea;--accent:#2b2f6b}
@media (prefers-color-scheme:dark){:root{--bg:#14161d;--card:#1d2029;--ink:#eceef4;--muted:#9aa1b2;--line:#2d313d;--ok:#6fd39f;--okbg:#17301f;--no:#ff8a80;--nobg:#3a1c1b;--accent:#a9adf0}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:28px 16px 48px}h1{margin:0 0 4px;font-size:26px}.sub{color:var(--muted);margin:0 0 22px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-bottom:28px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}.who{font-weight:700;font-size:17px}.who span{display:block;font-weight:400;font-size:13px;color:var(--muted)}
.big{font-size:44px;font-weight:800;margin:8px 0 6px;color:var(--accent)}.big small{font-size:18px;font-weight:600;color:var(--muted)}
.bar{height:6px;border-radius:4px;background:var(--line);overflow:hidden;margin-bottom:12px}.bar i{display:block;height:100%;background:var(--accent);border-radius:4px}
dl{display:grid;grid-template-columns:1fr auto;gap:4px 10px;margin:0;font-size:13.5px}dt{color:var(--muted)}dd{margin:0;font-weight:600;text-align:right}
h2{font-size:18px;margin:0 0 4px}.hint{color:var(--muted);font-size:13.5px;margin:0 0 10px}
.wrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px}table{border-collapse:collapse;width:100%;min-width:640px}
th,td{padding:11px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-size:14px}thead th{font-size:12.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
tr.q{cursor:pointer}tr.q:hover th{color:var(--accent)}tr.q th{font-weight:500;width:40%}.role{display:block;font-size:12px;color:var(--muted);font-weight:600}
.more{display:block;font-size:12px;color:var(--accent);margin-top:3px}td.ok{background:var(--okbg);color:var(--ok)}td.no{background:var(--nobg);color:var(--no)}td.na{color:var(--muted)}
td b{font-size:16px;margin-right:4px}.t{display:block;font-size:12px;opacity:.75}
tr.ans td{background:var(--bg)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.grid h4{margin:0 0 4px;font-size:13px;color:var(--muted)}.grid p{margin:0;white-space:pre-wrap}
footer{color:var(--muted);font-size:13px;margin-top:18px}</style></head><body><main>
<h1>Vaani model scorecard</h1><p class="sub">The same ${CASES.length} real questions, asked to each model, with every answer checked against ${pack.company.name}'s database. Pass mark for ${pack.company.name}'s own model: 10 of ${CASES.length}, every refusal right, about 10 seconds an answer.</p>
<div class="cards">${cards}</div>
<h2>Question by question</h2><p class="hint">Click a question to read what each model actually said.</p>
<div class="wrap"><table><thead><tr><th>Question</th>${runs.map((r) => `<th>${esc(nice(r.summary.provider))}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
<footer>This page stays on this Mac; it contains real business numbers. It updates each time a test is run.</footer></main>
<script>document.querySelectorAll("tr.q").forEach(function(r){function t(){var a=r.nextElementSibling;a.hidden=!a.hidden;r.querySelector(".more").textContent=a.hidden?"Show answers":"Hide answers";}r.onclick=t;r.onkeydown=function(e){if(e.key==="Enter"||e.key===" "){e.preventDefault();t();}};});</script></body></html>`;
  const out = path.join(dir, "scorecard.html");
  fs.writeFileSync(out, html);
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log("wrote", buildReport());
