// Lists the questions Vaani could not answer instantly, joined after a pause, or rewrote with the tidy-up step, from
// the app's misses.jsonl, so they can be checked and added to the tests. Usage:
//   node scripts/review-misses.js [days=7]        (VAANI_COMPANY picks the company; default ttk-prestige)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const company = process.env.VAANI_COMPANY || "ttk-prestige";
const file = path.join(os.homedir(), "Library/Application Support/Vaani/companies", company, "misses.jsonl");
const days = Number(process.argv[2] || 7), since = Date.now() - days * 86400000;
if (!fs.existsSync(file)) { console.log(`Nothing collected yet (${file}).`); process.exit(0); }
const rows = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((r) => r && Date.parse(r.at) >= since);
const by = (k) => rows.filter((r) => r.kind === k);
const line = (r) => `  ${r.at.slice(0, 16).replace("T", " ")}  ${r.prev ? `[after: “${r.prev}”] ` : ""}“${r.heard}”${r.alt ? `  (other version: “${r.alt}”)` : ""}${r.clean ? `\n      → understood as “${r.clean}”` : ""}${r.ms ? `  ${(r.ms / 1000).toFixed(1)} s` : ""}${r.ok === false ? "  FAILED" : ""}`;
console.log(`Last ${days} days: ${rows.length} questions to review\n`);
for (const [k, title] of [["tidied", "Made instant by the tidy-up step (check the meaning was kept)"], ["joined", "Joined after a pause"], ["slow", "Went the slow way (candidates for the fast lane)"]]) {
  const list = by(k); if (!list.length) continue;
  console.log(`${title}: ${list.length}`); for (const r of list) console.log(line(r)); console.log("");
}
