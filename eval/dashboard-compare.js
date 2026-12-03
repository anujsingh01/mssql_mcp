// Asks Vaani's own certified tools every number shown in "Sales Dashboards.pdf" (refreshed 9 Nov 2026, sales up to
// 8 Nov) and compares. Usage: node eval/dashboard-compare.js [copy|live]   → eval/results/dashboard-compare-<mode>.json
// The dashboard values are the ones read from the PDF for scripts/chart-compare.py.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const mode = process.argv[2] || "copy";
process.env.VAANI_COMPANY ||= "ttk-prestige";
if (mode === "copy") process.env.VAANI_LOCAL_ONLY = "1"; else process.env.VAANI_LIVE_ONLY = "1";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadKey } = await import("../src/keys.js");
const { registerCertified } = await import("../src/certified.js");
const h = {}; registerCertified({ registerTool: (n, _d, fn) => { h[n] = fn; } }, loadKey("owner"));
const call = async (name, args) => { const r = await h[name](args); const t = r.content[0].text; if (r.isError) throw new Error(t); return JSON.parse(t); };
const AS_OF = "2026-11-08", M = 1e6, K = 1e3;

const rows = [];
const add = (chart, period, item, dashboard, vaani, unit) => rows.push({ chart, period, item, dashboard, vaani: vaani == null ? null : Math.round(vaani * 100) / 100, unit });
// Dashboard values (₹ million for revenue, thousand pieces for quantity, as printed)
const REV = {
  MTD: { cards: [690, 222], seg: { APPLIANCES: 362, TRADITIONAL: 321, SPARES: 7 }, ch: { AD: 32, ARD: 239, ASC: 4, CSD: 78, D2C: 1, "E-Comm B2B": 85, "E-Comm B2C": 21, INSTITUTION: 21, "OLFS-NC": 25, PSK: 121, "Q COM B2B": 27 },
    cat: { "PRESSURE COOKERS": 190, COOKING: 187, COOKWARE: 115, "SMALL DOMESTIC APPLIANCES": 104, "FOOD PREP": 65, "KITCHEN HARDWARE": 7, ACCESSORIES: 6, "SPARES APPLIANCES": 4, "BOTTLES & FLASKS": 3, "SPARES TRADITIONAL": 3, "ELECTRIC PRESSURE COOKERS": 3, "NON-ELECTRICAL": 2 } },
  YTD: { cards: [22941, 17695], seg: { APPLIANCES: 11362, TRADITIONAL: 11225, SPARES: 354 }, ch: { AD: 1502, ARD: 7478, ASC: 138, CSD: 1034, "E-Comm B2B": 3955, "E-Comm B2C": 460, "OLFS RC": 1318, "OLFS-NC": 1487, Others: 88, PSK: 3489, "Q COM B2B": 986 },
    cat: { COOKWARE: 4063, "SMALL DOMESTIC APPLIANCES": 2452, "FOOD PREP": 2229, "KITCHEN HARDWARE": 294, ACCESSORIES: 229, "SPARES TRADITIONAL": 207, "SPARES APPLIANCES": 147, "NON-ELECTRICAL": 107, "BOTTLES & FLASKS": 41, "ELECTRIC PRESSURE COOKERS": 37 } },
};
const QTY = {
  MTD: { cards: [627, 348], seg: { TRADITIONAL: 336, APPLIANCES: 210, SPARES: 81 }, ch: { AD: 32, ARD: 193, ASC: 18, CSD: 63, D2C: 1, "E-Comm B2B": 48, Exports: 18, INSTITUTION: 21, "OLFS-NC": 39, Others: 1, PSK: 90, "Q COM B2B": 64 },
    cat: { ACCESSORIES: 61, "BOTTLES & FLASKS": 6, COOKING: 73, COOKWARE: 141, "FOOD PREP": 26 } },
  QTD: { cards: [4198, 3741], seg: { TRADITIONAL: 2104, APPLIANCES: 1307, SPARES: 786 }, ch: { AD: 250, ARD: 1543, ASC: 104, CSD: 158, "E-Comm B2C": 72, INSTITUTION: 176, "OLFS RC": 128, "OLFS-NC": 359, Others: 2, PSK: 490, "Q COM B2B": 371 },
    cat: { "BOTTLES & FLASKS": 25, "CLEANING AIDS": 1, COOKWARE: 987, "ELECTRIC PRESSURE COOKERS": 2, "FOOD PREP": 168, "KITCHEN HARDWARE": 5 } },
  YTD: { cards: [23180, 21696], seg: { TRADITIONAL: 12293, APPLIANCES: 5684, SPARES: 5203 }, ch: { AD: 1575, ARD: 8149, ASC: 670, "E-Comm B2B": 2797, "E-Comm B2C": 290, INSTITUTION: 462, "OLFS RC": 781, "OLFS-NC": 2434, Others: 100, PSK: 2608, "Q COM B2B": 1718 },
    cat: { ACCESSORIES: 2667, "BOTTLES & FLASKS": 98, "CLEANING AIDS": 7, COOKING: 2662, COOKWARE: 5342, "ELECTRIC PRESSURE COOKERS": 7, ELECTRICAL: 2, "FOOD PREP": 866, "KITCHEN HARDWARE": 26, "MICROWAVE COOKERS": 5 } },
};
const BR_REV = { South: 11009888825, Bangalore: 3693587136, Hyderabad: 1668918434, Ernakulam: 1382644002, Trichy: 1355363145, Chennai: 1099623557, Vijayawada: 957660666, Hubli: 678875273, Goa: 173216612, East: 2211540268, Calcutta: 1172048064, Guwahati: 356980989, Cuttack: 321618575, Patna: 245308080, Jharkhand: 115584560, North: 4371734781, Haryana: 2149957914, Delhi: 626879234, Gaziabad: 398958536, Ludhiana: 389186837, Lucknow: 344168371, Jaipur: 291876964, "Jammu & Kashmir": 121963179, Uttaranchal: 48605844, West: 2903134897, Mumbai: 1073579497, Pune: 902125562, Ahmedabad: 508408651, Indore: 273144572, Raipur: 145876615 };
const BR_QTY = { South: 11300797, Bangalore: 3587664, Hyderabad: 1732981, Ernakulam: 1598765, Trichy: 1486499, Chennai: 1236077, Vijayawada: 890183, Hubli: 593084, Goa: 175544, East: 2174943, Calcutta: 1149793, Guwahati: 356740, Cuttack: 299116, Patna: 254447, Jharkhand: 114847, North: 4050298, Haryana: 1864446, Delhi: 578880, Gaziabad: 456085, Ludhiana: 378720, Lucknow: 356444, Jaipur: 284145, "Jammu & Kashmir": 74305, Uttaranchal: 57187, West: 3425026, Mumbai: 1303195, Pune: 995394, Ahmedabad: 644673, Indore: 322495, Raipur: 159269 };
const CH_TABLE = { rev: { AD: 1502164814, ARD: 7477984588, ASC: 137552920, "Cash & Carry": 177482520, CPC: 256492898, CSD: 1033884019, D2C: 73520733, "E-Comm B2B": 3954504046, "E-Comm B2C": 459975646, Exports: 355198375, "IKEA - Dom sales": 28739159, INSTITUTION: 438364490, "Oil Companies": 9747091, "OLFS RC": 1317657163, "OLFS-NC": 1486764991, Others: 88098270 },
  qty: { AD: 1575056, ARD: 8148863, ASC: 670479, "Cash & Carry": 164105, CPC: 226456, CSD: 694137, D2C: 33532, "E-Comm B2B": 2797043, "E-Comm B2C": 289904, Exports: 371664, "IKEA - Dom sales": 43576, INSTITUTION: 462304, "Oil Companies": 43388, "OLFS RC": 780988, "OLFS-NC": 2434402, Others: 99625 } };

const split = async (period, measure, by) => {
  const r = await call("why_did_it_move", { period, measure, by, top: 25, as_of: AS_OF });
  const map = {}; for (const x of r.answer.biggest_causes) map[x[by]] = x.this_period; return map;
};
for (const [measure, D, scale, unit] of [["revenue", REV, M, "₹ M"], ["quantity", QTY, K, "K pcs"]]) {
  for (const [period, d] of Object.entries(D)) {
    const s = (await call("sales_summary", { period, as_of: AS_OF })).answer;
    const v = measure === "revenue" ? [s.domestic_revenue.this_period.rupees, s.domestic_revenue.same_dates_last_year.rupees] : [s.pieces.this_period, s.pieces.same_dates_last_year];
    add(`${measure} card`, period, "This year", d.cards[0], v[0] / scale, unit);
    add(`${measure} card`, period, "Last year, same dates", d.cards[1], v[1] / scale, unit);
    for (const [by, key] of [["segment", "seg"], ["channel", "ch"], ["category", "cat"]]) {
      const got = await split(period, measure, by);
      for (const [item, dv] of Object.entries(d[key])) add(`${measure} by ${by}`, period, item, dv, got[item] == null ? null : got[item] / scale, unit);
    }
  }
}
for (const [measure, D, unit] of [["revenue", BR_REV, "₹"], ["quantity", BR_QTY, "pcs"]]) {
  const REGIONS = ["South", "East", "North", "West"];
  for (const [item, dv] of Object.entries(D)) {
    const s = (await call("sales_summary", { period: "YTD", as_of: AS_OF, ...(REGIONS.includes(item) ? { region: item } : { branch: item }) })).answer;
    add(`${measure} branch table`, "YTD", item, dv, measure === "revenue" ? s.domestic_revenue.this_period.rupees : s.pieces.this_period, unit);
  }
}
for (const [measure, key, unit] of [["revenue", "rev", "₹"], ["quantity", "qty", "pcs"]]) {
  const got = await split("YTD", measure, "channel");
  for (const [item, dv] of Object.entries(CH_TABLE[key])) add(`${measure} channel table`, "YTD", item, dv, got[item] ?? null, unit);
}
// Verdict: within 0.5%, or within the rounding of a figure printed in millions/thousands
for (const r of rows) {
  const tol = Math.max(Math.abs(r.dashboard) * 0.005, r.unit.includes("M") || r.unit.includes("K") ? 0.5 : 0);
  r.diff_pct = r.vaani == null ? null : Math.round(((r.vaani - r.dashboard) / (Math.abs(r.dashboard) || 1)) * 10000) / 100;
  r.result = r.vaani == null ? "missing" : Math.abs(r.vaani - r.dashboard) <= tol ? "match" : "differs";
}
fs.mkdirSync(path.join(root, "eval/results"), { recursive: true });
fs.writeFileSync(path.join(root, `eval/results/dashboard-compare-${mode}.json`), JSON.stringify(rows, null, 1));
const by = {}; for (const r of rows) { by[r.chart] ||= { match: 0, differs: 0, missing: 0 }; by[r.chart][r.result]++; }
console.log(`mode: ${mode}`); console.table(by);
const tot = rows.reduce((a, r) => (a[r.result]++, a), { match: 0, differs: 0, missing: 0 }); console.log("total", tot);
for (const r of rows.filter((r) => r.result !== "match")) console.log(`${r.result.padEnd(8)} ${r.chart} ${r.period} ${r.item}: dashboard ${r.dashboard} vaani ${r.vaani} (${r.diff_pct}%)`);
process.exit(0);
