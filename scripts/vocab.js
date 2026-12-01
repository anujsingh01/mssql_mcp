// Prints the names a company uses (branches, regions, channels, product groups and its biggest customers), one per
// line, from the morning copy, so speech recognition expects them. Usage: node scripts/vocab.js  (VAANI_COMPANY picks the company)
import * as local from "../src/local.js";

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim().replace(/\b(pvt|private|ltd|limited|llp|co|inc)\.?$/gi, "").replace(/\s+(pvt|private)\s*$/i, "").trim()
  .split(" ").map((w) => (/\d/.test(w) || (w.length <= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)) ? w.toUpperCase() : w.toLowerCase().replace(/(^|[-&])\w/g, (c) => c.toUpperCase()))).join(" ");
try {
  const info = local.localInfo();
  if (!info) process.exit(0);
  const db = local.openCopy(), out = new Set();
  const asOf = Number(info.data_as_of.replace(/-/g, "")), from = asOf - 10000;
  // Most useful first (Whisper reads only the first few dozen): channels and product groups, the biggest customers, then places.
  const cols = (list) => { for (const col of list) for (const r of db.prepare(`SELECT DISTINCT ${col} AS x FROM cube WHERE ${col} IS NOT NULL`).all()) if (r.x && r.x.length > 2) out.add(tidy(r.x)); };
  cols(["channel", "segment", "category"]);
  for (const r of db.prepare("SELECT customer AS x, SUM(r) AS v FROM v WHERE d > ? AND customer IS NOT NULL GROUP BY customer ORDER BY v DESC LIMIT 60").all(from)) out.add(tidy(r.x));
  cols(["branch", "region"]);
  process.stdout.write([...out].filter((x) => x.length > 2 && x.length < 40).slice(0, 100).join("\n") + "\n");
} catch (e) { process.stderr.write(e.message + "\n"); process.exitCode = 1; }
