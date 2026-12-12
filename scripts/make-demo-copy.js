#!/usr/bin/env node
// Builds the made-up morning copy for the demo company (VAANI_COMPANY=northwind-demo), in exactly the same
// shape as a real company's copy, so the same answer code runs on it. Same numbers every time (seeded).
//   VAANI_COMPANY=northwind-demo node scripts/make-demo-copy.js
process.removeAllListeners("warning");
import fs from "node:fs";
import { createRequire } from "node:module";
const { DatabaseSync } = await import("node:sqlite");
const { FACT, META, LISTS, finishCopy } = await import("../src/copy-schema.js");
const pack = createRequire(import.meta.url)("../src/company.cjs");
if (pack.live) { console.error(`${pack.company.name} has a live database; build its copy with sync-local.js instead.`); process.exit(1); }

let seed = 20261128;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const branches = [["P01", "Northgate", "West"], ["I01", "Riverside", "Central"], ["K01", "Hilltop", "South"]];
const channels = ["Retail", "Online", "Institution"];
const products = [["NW-101", "Tri-ply Kadai 24cm", "COOKWARE", "Kadai", "COOKWARE"], ["NW-102", "Pressure Cooker 5L", "COOKWARE", "Pressure cooker", "PRESSURE COOKER"],
  ["NW-103", "Non-stick Tawa", "COOKWARE", "Tawa", "COOKWARE"], ["NW-104", "Steel Casserole Set", "COOKWARE", "Serveware", "COOKWARE"],
  ["NW-201", "Mixer Grinder 750W", "APPLIANCES", "Mixer", "MIXER GRINDER"], ["NW-202", "Induction Cooktop", "APPLIANCES", "Induction", "INDUCTION"],
  ["NW-203", "Electric Kettle 1.5L", "APPLIANCES", "Kettle", "KETTLE"], ["NW-204", "Air Fryer 4L", "APPLIANCES", "Air fryer", "AIR FRYER"],
  ["NW-301", "Gasket 5L", "SPARES", "Gasket", "SPARES"], ["NW-302", "Whistle Weight", "SPARES", "Weight", "SPARES"]];
const price = { "NW-101": 1450, "NW-102": 2200, "NW-103": 890, "NW-104": 2650, "NW-201": 3400, "NW-202": 2900, "NW-203": 1250, "NW-204": 5200, "NW-301": 180, "NW-302": 120 };
const customers = [];
for (const [code, name] of branches) for (let i = 1; i <= 10; i++) customers.push({ code: `${code}-C${String(i).padStart(2, "0")}`, name: `${name} Customer ${i} (demo)`, branch: code, channel: channels[i % 3] });

const file = pack.data("local.sqlite"), tmp = file + ".building";
fs.rmSync(tmp, { force: true });
const db = new DatabaseSync(tmp);
db.exec(`${FACT}; ${META};`);
for (const [name, cols] of Object.entries(LISTS)) db.exec(`CREATE TABLE ${name} (${cols});`);
const ins = (t, rows) => { const st = db.prepare(`INSERT INTO ${t} VALUES (${rows[0].map(() => "?").join(",")})`); db.exec("BEGIN"); for (const r of rows) st.run(...r); db.exec("COMMIT"); };
ins("branch", branches.map(([c, n, r]) => [c, n, r, 1]));
ins("product", products.map(([c, n, s, cat, b]) => [c, n, s, cat, b]));
ins("customer", customers.map((c) => [c.code, c.name, c.channel, 1]));

// Daily sales from April 2025 to today: this year runs about 12% ahead of last year; Hilltop peaks around Onam.
const today = process.env.DEMO_TODAY ? new Date(process.env.DEMO_TODAY) : new Date(); const end = Number(today.toISOString().slice(0, 10).replace(/-/g, ""));
const fact = [];
for (let d = new Date(Date.UTC(2025, 3, 1)); Number(d.toISOString().slice(0, 10).replace(/-/g, "")) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() === 0) continue; // no billing on Sundays
  const n = Number(d.toISOString().slice(0, 10).replace(/-/g, "")), m = d.getUTCMonth() + 1, fy26 = n >= 20260401;
  for (const c of customers) {
    if (rnd() > 0.35) continue;
    const p = products[Math.floor(rnd() * products.length)][0];
    const lift = (fy26 ? 1.12 : 1) * (c.branch === "K01" && (m === 8 || m === 9) ? 1.6 : 1) * ([11, 12, 1, 2].includes(m) ? 1.15 : 1);
    const q = Math.max(1, Math.round((2 + rnd() * 10) * lift)), r = q * price[p] * (0.95 + rnd() * 0.1), free = rnd() < 0.05 ? 1 : 0;
    fact.push([n, c.branch, c.code, p, `R${c.branch}`, "DOM", q, Math.round(r), Math.round(r), 1, free, q]);
  }
}
ins("fact", fact);
// Budget and targets for this financial year, a little below the pace of this year's sales.
const months = [202604, 202605, 202606, 202607, 202608, 202609, 202610, 202611, 202612, 202701, 202702, 202703];
const perMonth = (code) => db.prepare("SELECT SUM(q) q, SUM(r) r FROM fact WHERE p = ? AND d >= 20250401 AND d < 20260401").get(code);
const budget = [], target = [];
for (const ym of months) for (const ch of channels) for (const [code, , , , bcat] of products) { const py = perMonth(code); budget.push([ym, ch, code, "Normal", Math.round((py.q / 12 / 3) * 1.08), 0, Math.round((py.r / 12 / 3) * 1.08), 1]); }
for (const ym of months) for (const [code] of branches) for (const b of [...new Set(products.map((p) => p[4]))]) target.push([ym, code, "1", "10", b, 0, 0, 1]);
ins("budget", budget);
ins("target", target);
finishCopy(db);
const iso = (n) => `${String(n).slice(0, 4)}-${String(n).slice(4, 6)}-${String(n).slice(6, 8)}`;
const asOf = db.prepare("SELECT MAX(d) d FROM fact").get().d;
ins("meta", [["synced_at", new Date().toISOString()], ["data_as_of", iso(asOf)], ["from", "2025-04-01"], ["demo", "made-up data"]]);
db.close();
fs.renameSync(tmp, file);
console.log(JSON.stringify({ step: "done", company: pack.id, file, lines: fact.length, data_as_of: iso(asOf) }));
