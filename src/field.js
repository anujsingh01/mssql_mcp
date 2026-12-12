// Field-sales questions: the dealer is at the centre. Which dealers to visit, what one dealer buys and has stopped
// buying, what similar dealers buy that it does not, categories and products, launches, the season ahead, and where a
// salesperson stands among colleagues. All from the morning copy; the key's row filter applies as everywhere else
// (a salesperson sees only their own dealers). Comparisons with similar dealers or colleagues use shares and ranks
// only, never another dealer's or person's numbers.
import { z } from "zod";
import { audited } from "./audit.js";
import { RULES_VERSION, hiddenBy, round, growth, crore } from "./golden.js";
import * as local from "./local.js";

// ---------- dates (yyyymmdd numbers, as in the copy) ----------
const D = (n) => new Date(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100));
const N = (dt) => dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
const add = (n, days) => N(new Date(D(n).getTime() + days * 864e5));
const iso = (n) => (n ? `${String(n).slice(0, 4)}-${String(n).slice(4, 6)}-${String(n).slice(6, 8)}` : null);
const ly = (n) => (n % 10000 === 229 ? n - 10001 : n - 10000);
const monthStart = (n, back = 0) => { let y = Math.floor(n / 10000), m = Math.floor(n / 100) % 100 - back; while (m <= 0) { m += 12; y--; } return y * 10000 + m * 100 + 1; };
const daysBetween = (a, b) => Math.round((D(b) - D(a)) / 864e5);
const MONTH = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const lakh = (v) => round(Number(v || 0) / 1e5, 1);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

const PERIODS = ["MTD", "QTD", "YTD", "LAST_MONTH", "LAST_3_MONTHS", "LAST_12_MONTHS"];
function win(period, asOf) {
  const e = Number(asOf.replace(/-/g, "")), y = Math.floor(e / 10000), m = Math.floor(e / 100) % 100, end = add(e, 1);
  const w = {
    MTD: [monthStart(e), end, "this month so far"],
    QTD: [y * 10000 + (m >= 10 ? 10 : m >= 7 ? 7 : m >= 4 ? 4 : 1) * 100 + 1, end, "this quarter so far"],
    YTD: [(m >= 4 ? y : y - 1) * 10000 + 401, end, "this financial year so far"],
    LAST_MONTH: [monthStart(e, 1), monthStart(e), `${MONTH[Math.floor(monthStart(e, 1) / 100) % 100]} (last full month)`],
    LAST_3_MONTHS: [monthStart(e, 3), monthStart(e), "the last 3 full months"],
    LAST_12_MONTHS: [add(e, -364), end, "the last 12 months"],
  }[period];
  return { cf: w[0], ct: w[1], pf: ly(w[0]), pt: ly(w[1]), label: w[2], period, text: `${iso(w[0])} to ${iso(add(w[1], -1))}, against ${iso(ly(w[0]))} to ${iso(add(ly(w[1]), -1))}` };
}

// The copy starts in April 2025: a comparison window that begins earlier has no full base, so no growth is given for it.
let copyStart = null;
const startOfCopy = (d) => (copyStart ??= d.prepare("SELECT MIN(d) AS d FROM fact").get().d);
const fair = (w, d) => w.pf >= startOfCopy(d);
function needCopy() {
  const info = local.localInfo();
  if (!info) throw new Error("The morning copy is not on this computer yet. Refresh the data first.");
  return info;
}
const NOT_IN_DATA = "Not in Vaani's data: payments and credit, pending orders, depot or dealer stock, schemes, incentives, visit notes, complaints by dealer, competitor information and margins.";
const rcpt = (key, tool, info, extra) => ({
  tool, key: key.label, rules_version: RULES_VERSION, data_as_of: info.data_as_of,
  source: `Morning copy made ${new Date(info.synced_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (sales up to ${info.data_as_of})`,
  your_key_hid: hiddenBy(key), not_in_data: NOT_IN_DATA, ...extra,
});

// ---------- finding a dealer from a spoken name ("santosh super store", "kala associates", a code) ----------
const GENERIC = new Set(["the", "and", "co", "company", "stores", "store", "traders", "trader", "enterprises", "enterprise", "agencies", "agency", "limited", "ltd", "pvt", "private", "m/s", "ms", "sons", "son", "brothers", "bros", "india", "shop", "centre", "center", "mart", "home", "appliances", "associates", "corporation", "marketing", "distributors", "sales"]);
const norm = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const grams = (s) => { const g = new Map(), t = ` ${s} `; for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); g.set(k, (g.get(k) || 0) + 1); } return g; };
function dice(a, b) {
  if (a === b) return 1; const A = grams(a), B = grams(b); let both = 0, n = 0;
  for (const [k, v] of A) { both += Math.min(v, B.get(k) || 0); n += v; } for (const v of B.values()) n += v;
  return n ? (2 * both) / n : 0;
}
function nameScore(q, name) {
  const a = norm(q), b = norm(name); if (!a || !b) return 0;
  if (b === a) return 1; if (b.includes(a) && a.length >= 5) return 0.97;
  const qt = a.split(" ").filter((t) => t.length > 1), nt = b.split(" ");
  const key = qt.filter((t) => !GENERIC.has(t)), use = key.length ? key : qt;
  const per = use.map((t) => Math.max(...nt.map((u) => dice(t, u))));
  const s = per.reduce((x, y) => x + y, 0) / per.length;
  const generic = qt.filter((t) => GENERIC.has(t)); // "super stores" vs "super store": a small bonus when the rest also fits
  const g = generic.length ? generic.map((t) => Math.max(...nt.map((u) => dice(t, u)))).reduce((x, y) => x + y, 0) / generic.length : 1;
  return s * 0.85 + g * 0.15;
}
function findDealer(d, s, q) {
  const text = String(q || "").trim();
  if (!text) return { error: "Say which dealer: a name or a dealer code." };
  let cands;
  if (/^\d{5,}$/.test(text)) cands = d.prepare("SELECT code, name FROM customer WHERE code = ?").all(text).map((x) => ({ ...x, score: 1 }));
  else cands = d.prepare("SELECT code, name FROM customer").all().map((x) => ({ ...x, score: nameScore(text, x.name) })).filter((x) => x.score >= 0.72).sort((a, b) => b.score - a.score).slice(0, 60);
  if (!cands.length) return { error: `No dealer named like "${text}".` };
  // Keep only dealers this key covers that bought in the last 24 months.
  const codes = cands.map((x) => x.code), since = add(Number(local.localInfo().data_as_of.replace(/-/g, "")), -730);
  const seen = new Set(d.prepare(`SELECT DISTINCT customer_code AS c FROM v WHERE customer_code IN (${codes.map(() => "?").join(",")}) AND d >= ? AND org = 'DOM'${s.where}`).all(...codes, since, ...s.args).map((x) => x.c));
  const mine = cands.filter((x) => seen.has(x.code));
  if (!mine.length) return { error: `No dealer named like "${text}" among the dealers your key covers.` };
  // One business often has a code per branch: codes with the same name are one dealer.
  const best = mine[0], same = (x) => norm(x.name) === norm(best.name);
  const rivals = [...new Set(mine.filter((x) => !same(x) && x.score >= best.score - 0.04).map((x) => x.name))];
  if (rivals.length && best.score < 0.99) return { choose_one: [best.name, ...rivals].slice(0, 8), note: "Several dealers sound like that. Ask again with the area or the full name." };
  return { name: best.name, codes: mine.filter(same).map((x) => x.code), sure: best.score >= 0.86 };
}

// ---------- the launches: products first sold after the copy's first quarter ----------
let launchCache = null;
function launches(d) {
  const mt = local.localInfo().synced_at;
  if (launchCache?.mt === mt) return launchCache.rows;
  const first = d.prepare("SELECT MIN(d) AS d FROM fact").get().d;
  // First the products whose first sale is recent (quick on the product index), then their dealers.
  const fresh = d.prepare("SELECT p, MIN(d) AS first_d FROM fact GROUP BY p HAVING MIN(d) >= ?").all(add(first, 90));
  const one = d.prepare(`SELECT MIN(f.d) AS first_d, COUNT(DISTINCT f.c) AS dealers, MAX(pr.name) AS name, MAX(pr.category) AS category FROM fact f LEFT JOIN product pr ON pr.code = f.p WHERE f.p = ? AND f.o = 'DOM' AND f.r > 0`);
  const rows = fresh.map((x) => ({ code: x.p, ...one.get(x.p) })).filter((x) => x.dealers >= 15 && x.first_d);
  launchCache = { mt, rows }; return rows;
}

// ---------- one pass over the dealers a key covers ----------
function dealerRows(d, s, w, e) {
  const l12 = add(e, -364), m0 = monthStart(e), l3 = monthStart(e, 3), p3 = monthStart(e, 6);
  return d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, MAX(channel) AS channel, MAX(branch) AS branch,
      SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS py,
      SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS r12, COUNT(DISTINCT CASE WHEN d >= ? AND r > 0 THEN d END) AS od12,
      COUNT(DISTINCT CASE WHEN d >= ? AND r > 0 THEN d / 100 END) AS months12,
      SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS last3, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS prev3,
      SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS mtd, MAX(CASE WHEN r > 0 THEN d END) AS last_d
    FROM v WHERE d >= ? AND org = 'DOM'${s.where} GROUP BY customer_code`)
    .all(w.cf, w.ct, w.pf, w.pt, l12, l12, l12, l3, m0, p3, l3, m0, Math.min(w.pf, ly(l12)), ...s.args)
    .map((x) => ({ ...x, days_since: x.last_d ? daysBetween(x.last_d, e) : null }));
}
const brief = (x, extra = {}) => ({ dealer: x.name, code: x.code, branch: x.branch, channel: x.channel, last_12_months_lakh: lakh(x.r12), last_order: iso(x.last_d), days_since_last_order: x.days_since, ...extra });

function categoryRows(d, s, codes, from, to) {
  if (!codes.length) return [];
  return d.prepare(`SELECT customer_code AS code, category, SUM(r) AS r FROM v WHERE customer_code IN (${codes.map(() => "?").join(",")}) AND d >= ? AND d < ? AND org = 'DOM'${s.where} GROUP BY customer_code, category`).all(...codes, from, to, ...s.args);
}

export function registerField(server, key) {
  // Defaults are applied here too, so the tools behave the same however they are called.
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (raw) => { const args = z.object(def.inputSchema).parse(raw || {}); const info = needCopy(); const d = local.openCopy(); const s = local.scope(key, {}, true); return fn(args, { info, d, s, e: Number(info.data_as_of.replace(/-/g, "")) }); }));

  tool("dealer_list", {
    title: "Which dealers",
    description: `Lists the dealers (customers) the caller covers that match one condition, biggest first. Use it for any "which dealers..." question from a salesperson or manager. kind:
- dropped: sales fell by more than threshold % (default 15) against the same dates last year, with the categories that fell most (the likely reason in the data).
- growing: sales rose by more than threshold %.
- quiet: regular buyers (6+ of the last 12 months) with no order for days (default 45) or more.
- due_this_month: dealers who buy almost every month but have not ordered yet this month, with their usual monthly value (orders to close, last-week push).
- at_risk: sales over the last 3 months well below the 3 months before or last year, and ordering less often than usual (at risk of moving away).
- visit_priority: who to visit for the most sales impact: size combined with a drop, a missed month or going quiet, each with the reason.
- grades: A, B and C dealers by the last 12 months (A = the biggest dealers making 70% of sales, B the next 20%, C the rest), with how much each grade buys and is growing (for splitting time).
- one_category: dealers buying mostly one category (share at or above threshold %, default 70).
- small_frequent: dealers ordering often in small amounts (orders could be combined).
- seasonal: dealers whose sales peak in particular months (festive, wedding season), with their peak months.
- gifting: dealers selling the most cookware and appliances in the wedding months.
- institutional: dealers in institution or canteen channels, or who place occasional bulk orders.
- launch_adopters: dealers who took up new products early (good candidates for a new launch).
- top: the biggest dealers for the period.
Payments, pending orders, stock, schemes and visits are not in the data; say so when the question asks for them.`,
    inputSchema: {
      kind: z.enum(["dropped", "growing", "quiet", "due_this_month", "at_risk", "visit_priority", "grades", "one_category", "small_frequent", "seasonal", "gifting", "institutional", "launch_adopters", "top"]),
      period: z.enum(PERIODS).default("LAST_3_MONTHS").describe("For dropped, growing and top: the period compared with the same dates last year. LAST_MONTH = the last full month."),
      threshold: z.number().optional().describe("Percent for dropped/growing (default 15) or one_category (default 70)"),
      days: z.number().int().optional().describe("For quiet: days without an order (default 45)"),
      n: z.number().int().min(1).max(30).default(10),
      category: z.string().optional().describe("For one_category: only dealers whose main category is this, e.g. PRESSURE COOKER (\"cookers\"), COOKWARE, COOKING (stoves)"),
    },
  }, ({ kind, period, threshold, days, n, category }, { info, d, s, e }) => {
    const w = win(period, info.data_as_of), rows = dealerRows(d, s, w, e), l12 = add(e, -364);
    const active = rows.filter((x) => x.r12 > 0), total12 = active.reduce((t, x) => t + x.r12, 0);
    let list, note;
    const fellBy = (picked) => { // the categories that moved most for each listed dealer
      const cy = categoryRows(d, s, picked.map((x) => x.code), w.cf, w.ct), py = categoryRows(d, s, picked.map((x) => x.code), w.pf, w.pt);
      const m = new Map(); for (const r of py) m.set(`${r.code}|${r.category}`, { py: r.r, cy: 0, ...r }); for (const r of cy) { const k = `${r.code}|${r.category}`; m.set(k, { ...(m.get(k) || { py: 0, category: r.category, code: r.code }), cy: r.r }); }
      const by = new Map(); for (const v of m.values()) { const a = by.get(v.code) || []; a.push(v); by.set(v.code, a); }
      return (code, sign) => (by.get(code) || []).map((v) => ({ category: v.category, change_lakh: lakh(v.cy - v.py) })).filter((v) => sign * v.change_lakh > 0).sort((a, b) => sign * (b.change_lakh - a.change_lakh)).slice(0, 2);
    };
    if (["dropped", "growing"].includes(kind) && !fair(w, d)) return { answer: { kind, note: `The data starts in April 2025, so ${w.label} cannot be compared with a full year before. Ask for the last 3 months, last month, this quarter or this year so far instead.` }, receipt: rcpt(key, "dealer_list", info, {}) };
    if (kind === "dropped" || kind === "growing") {
      const t = threshold ?? 15, sign = kind === "dropped" ? -1 : 1;
      const big = active.filter((x) => x.py > 0 && (kind === "dropped" ? x.py >= 50000 : x.cy >= 50000));
      const hit = big.filter((x) => sign * growth(x.cy, x.py) >= t).sort((a, b) => sign * ((b.cy - b.py) - (a.cy - a.py)));
      const top = hit.slice(0, n), cats = fellBy(top);
      list = top.map((x) => brief(x, { this_period_lakh: lakh(x.cy), same_dates_last_year_lakh: lakh(x.py), growth_pct: growth(x.cy, x.py), [kind === "dropped" ? "fell_most_in" : "grew_most_in"]: cats(x.code, sign), stopped_ordering: x.days_since > 45 }));
      note = `${hit.length} of ${big.length} dealers (with at least Rs 50,000 in the period) ${kind === "dropped" ? "fell" : "grew"} by ${t}% or more. The data shows where sales fell, not why; reasons such as stock, payments or a competitor need the salesperson's knowledge.`;
    } else if (kind === "quiet") {
      const t = days ?? 45;
      const hit = active.filter((x) => x.months12 >= 6 && x.days_since >= t).sort((a, b) => b.r12 - a.r12);
      list = hit.slice(0, n).map((x) => brief(x, { months_ordered_of_last_12: x.months12, usual_monthly_lakh: lakh(x.r12 / 12) }));
      note = `${hit.length} regular dealers have not ordered for ${t} days or more.`;
    } else if (kind === "due_this_month") {
      const m0 = monthStart(e), hit = active.filter((x) => x.months12 >= 9 && (!x.last_d || x.last_d < m0)).sort((a, b) => b.r12 - a.r12);
      list = hit.slice(0, n).map((x) => brief(x, { months_ordered_of_last_12: x.months12, usual_monthly_lakh: lakh(x.r12 / 12) }));
      note = `${hit.length} dealers who order almost every month have not ordered yet this month; together they usually buy about ${lakh(hit.reduce((t, x) => t + x.r12 / 12, 0))} lakh a month. ${daysBetween(e, add(monthStart(add(e, 32)), 0))} days are left in the month.`;
    } else if (kind === "at_risk") {
      const hit = active.filter((x) => x.r12 >= 100000 && x.prev3 > 0 && x.last3 < x.prev3 * 0.6 && x.months12 >= 4).map((x) => ({ ...x, gap: x.od12 ? 365 / x.od12 : null }))
        .filter((x) => !x.gap || x.days_since > Math.max(20, x.gap * 1.5) || x.last3 < x.prev3 * 0.4).sort((a, b) => (b.prev3 - b.last3) - (a.prev3 - a.last3));
      list = hit.slice(0, n).map((x) => brief(x, { last_3_months_lakh: lakh(x.last3), three_months_before_lakh: lakh(x.prev3), change_pct: growth(x.last3, x.prev3), usual_days_between_orders: x.gap ? Math.round(x.gap) : null }));
      note = `${hit.length} sizeable dealers bought much less in the last 3 full months than the 3 before and are ordering less often. The data cannot say whether a competitor is involved.`;
    } else if (kind === "visit_priority") {
      const m0 = monthStart(e);
      const scored = active.filter((x) => x.r12 >= 50000).map((x) => {
        const why = [], monthly = x.r12 / 12; let score = 0;
        if (x.prev3 > 0 && x.last3 < x.prev3 * 0.75) { score += (x.prev3 - x.last3) / 3; why.push(`last 3 months down ${Math.abs(growth(x.last3, x.prev3))}% on the 3 before`); }
        if (x.months12 >= 9 && (!x.last_d || x.last_d < m0)) { score += monthly; why.push("usually orders every month, not yet this month"); }
        if (x.months12 >= 6 && x.days_since >= 45) { score += monthly; why.push(`no order for ${x.days_since} days`); }
        return { x, score, why };
      }).filter((v) => v.score > 0).sort((a, b) => b.score - a.score);
      list = scored.slice(0, n).map(({ x, score, why }) => brief(x, { usual_monthly_lakh: lakh(x.r12 / 12), sales_at_stake_lakh: lakh(score), why }));
      note = "Ranked by sales at stake from the sales data alone. Pending orders, payments and stock (also asked for in visit planning) are not in Vaani's data yet.";
    } else if (kind === "grades") {
      const sorted = [...active].sort((a, b) => b.r12 - a.r12); let run = 0;
      for (const x of sorted) { run += x.r12; x.grade = run <= total12 * 0.7 || x === sorted[0] ? "A" : run <= total12 * 0.9 ? "B" : "C"; }
      const g = ["A", "B", "C"].map((k) => { const a = sorted.filter((x) => x.grade === k), r = a.reduce((t, x) => t + x.r12, 0), l3 = a.reduce((t, x) => t + x.last3, 0), p3 = a.reduce((t, x) => t + x.prev3, 0);
        return { grade: k, dealers: a.length, share_of_sales_pct: round((r / total12) * 100, 1), sales_12_months_lakh: lakh(r), average_per_dealer_monthly_lakh: lakh(r / 12 / Math.max(1, a.length)), last_3_vs_3_before_pct: growth(l3, p3), quiet_45_days: a.filter((x) => x.days_since >= 45).length }; });
      list = g; note = `Graded by the last 12 months of sales (the company's own A/B/C grades are not in the data). A-grade dealers: ${sorted.filter((x) => x.grade === "A").slice(0, 8).map((x) => x.name).join(", ")}.`;
    } else if (kind === "one_category" || kind === "gifting") {
      const pool = active.filter((x) => x.r12 >= 100000);
      if (kind === "one_category") {
        const want = category ? (/^cookers?$/i.test(category.trim()) ? "PRESSURE COOKER" : category.toUpperCase().replace(/S$/, "")) : null;
        const t = threshold ?? 70, cats = categoryRows(d, s, pool.map((x) => x.code), l12, add(e, 1)), by = new Map();
        for (const c of cats) { const a = by.get(c.code) || []; a.push(c); by.set(c.code, a); }
        const hit = pool.map((x) => { const top = (by.get(x.code) || []).sort((a, b) => b.r - a.r)[0]; return { x, cat: top?.category, share: top ? round((top.r / x.r12) * 100) : 0 }; }).filter((v) => v.share >= t && (!want || String(v.cat || "").toUpperCase().includes(want))).sort((a, b) => b.x.r12 - a.x.r12);
        list = hit.slice(0, n).map(({ x, cat, share }) => brief(x, { main_category: cat, share_pct: share }));
        note = `${hit.length} of ${pool.length} dealers (Rs 1 lakh+ a year) buy ${t}% or more from one category.`;
      } else {
        const fy = Math.floor(ly(e) / 10000), wm = d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, MAX(branch) AS branch, MAX(channel) AS channel, SUM(r) AS r FROM v
          WHERE ((d >= ? AND d < ?) OR (d >= ? AND d < ?)) AND org = 'DOM' AND (category LIKE '%COOKWARE%' OR category LIKE '%PRESSURE COOKER%' OR segment LIKE '%Appliance%' OR category LIKE '%APPLIANCE%')${s.where}
          GROUP BY customer_code ORDER BY r DESC LIMIT ?`).all(fy * 10000 + 1101, (fy + 1) * 10000 + 301, (fy + 1) * 10000 + 401, (fy + 1) * 10000 + 701, ...s.args, n);
        const r12 = new Map(active.map((x) => [x.code, x]));
        list = wm.map((x) => ({ ...brief(r12.get(x.code) || x), wedding_months_cookware_and_appliances_lakh: lakh(x.r) }));
        note = "Ranked by cookware, pressure cooker and appliance sales in last year's wedding months (November to February and April to June).";
      }
    } else if (kind === "small_frequent") {
      const pool = active.filter((x) => x.od12 >= 24).map((x) => ({ ...x, avg: x.r12 / x.od12 })), cut = median(pool.map((x) => x.avg));
      const hit = pool.filter((x) => x.avg <= cut).sort((a, b) => b.od12 - a.od12);
      list = hit.slice(0, n).map((x) => brief(x, { orders_last_12_months: x.od12, average_order_rupees: round(x.avg) }));
      note = `${hit.length} dealers order twice a month or more with below-median order sizes (an order here = a day with invoices).`;
    } else if (kind === "seasonal") {
      const fy = Math.floor(ly(e) / 10000) - (Math.floor(e / 100) % 100 >= 4 ? 0 : 1);
      const mon = d.prepare(`SELECT customer_code AS code, d / 100 % 100 AS m, SUM(r) AS r FROM v WHERE d >= ? AND d < ? AND org = 'DOM'${s.where} GROUP BY customer_code, d / 100 % 100`).all(fy * 10000 + 401, (fy + 1) * 10000 + 401, ...s.args);
      const by = new Map(); for (const r of mon) { const a = by.get(r.code) || {}; a[r.m] = r.r; by.set(r.code, a); }
      const pool = active.filter((x) => x.r12 >= 100000 && by.has(x.code)).map((x) => {
        const m = by.get(x.code), tot = Object.values(m).reduce((t, v) => t + Math.max(0, v), 0); if (tot <= 0) return null;
        const peak = Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => MONTH[k]);
        const festive = ((m[9] || 0) + (m[10] || 0) + (m[11] || 0)) / tot, wedding = ((m[11] || 0) + (m[12] || 0) + (m[1] || 0) + (m[2] || 0) + (m[4] || 0) + (m[5] || 0)) / tot;
        return { x, peak, festive: round(festive * 100), wedding: round(wedding * 100) };
      }).filter(Boolean).filter((v) => v.festive >= 40 || v.wedding >= 65).sort((a, b) => b.x.r12 - a.x.r12);
      list = pool.slice(0, n).map(({ x, peak, festive, wedding }) => brief(x, { peak_months: peak, festive_sep_to_nov_share_pct: festive, wedding_months_share_pct: wedding }));
      note = `From the financial year ${fy}-${String(fy + 1).slice(2)}. A normal spread would put about 25% of a year's sales in September to November and 50% in the six wedding months. Stock is best pushed 3 to 4 weeks before a dealer's peak.`;
    } else if (kind === "institutional") {
      const big = d.prepare(`SELECT customer_code AS code, MAX(q) AS biggest, AVG(q) AS usual FROM (SELECT customer_code, d, SUM(q) AS q FROM v WHERE d >= ? AND org = 'DOM' AND q > 0${s.where} GROUP BY customer_code, d) GROUP BY customer_code`).all(l12, ...s.args);
      const bulk = new Map(big.filter((x) => x.biggest >= 200 && x.biggest >= 6 * x.usual).map((x) => [x.code, x]));
      const hit = active.filter((x) => /institut|csd|canteen|corporate|hotel|govt/i.test(`${x.channel} ${x.name}`) || bulk.has(x.code)).sort((a, b) => b.r12 - a.r12);
      list = hit.slice(0, n).map((x) => brief(x, { biggest_single_day_pieces: bulk.get(x.code)?.biggest ?? null, why: /institut|csd|canteen/i.test(x.channel || "") ? `channel ${x.channel}` : bulk.has(x.code) ? "occasional bulk orders" : "name suggests bulk buyers" }));
      note = "Institution and canteen channels, plus dealers with occasional very large orders (often bulk or corporate buyers). Who the end buyers are is not in the data.";
    } else if (kind === "launch_adopters") {
      const L = launches(d), codes = L.map((x) => x.code), first = new Map(L.map((x) => [x.code, x.first_d]));
      if (!codes.length) { list = []; note = "No new products found in the copy."; }
      else {
        const took = d.prepare(`SELECT customer_code AS code, product_code AS p, MIN(d) AS d FROM v WHERE product_code IN (${codes.map(() => "?").join(",")}) AND org = 'DOM' AND r > 0${s.where} GROUP BY customer_code, product_code`).all(...codes, ...s.args);
        const by = new Map(); for (const t of took) { const a = by.get(t.code) || { all: 0, early: 0 }; a.all++; if (daysBetween(first.get(t.p), t.d) <= 60) a.early++; by.set(t.code, a); }
        const hit = active.filter((x) => by.has(x.code)).sort((a, b) => by.get(b.code).early - by.get(a.code).early || by.get(b.code).all - by.get(a.code).all);
        list = hit.slice(0, n).map((x) => brief(x, { new_products_taken: by.get(x.code).all, taken_within_60_days_of_launch: by.get(x.code).early }));
        note = `${L.length} products were first sold after ${iso(add(d.prepare("SELECT MIN(d) AS d FROM fact").get().d, 90))} and reached 15+ dealers (treated as launches). Dealers ranked by how many they took within 60 days of launch.`;
      }
    } else {
      const ok = fair(w, d);
      list = [...active].sort((a, b) => b.cy - a.cy).slice(0, n).map((x) => brief(x, { this_period_lakh: lakh(x.cy), ...(ok ? { same_dates_last_year_lakh: lakh(x.py), growth_pct: growth(x.cy, x.py) } : {}) }));
      note = `Biggest dealers for ${w.label}.`;
    }
    return { answer: { kind, dealers_covered: active.length, period: ["dropped", "growing", "top"].includes(kind) ? w.label : undefined, list, note },
      receipt: rcpt(key, "dealer_list", info, { compared_with: ["dropped", "growing", "top"].includes(kind) ? w.text : "Last 12 months of invoices" }) };
  });

  tool("dealer_snapshot", {
    title: "One dealer, before a visit",
    description: "Everything the sales data says about one dealer, for a 30-second briefing or a visit plan: sales over the last 12 months and lately against last year, last order and usual gap between orders, usual ordering weekday, top products with the usual monthly quantity (a basis for the order to suggest), categories, products they stopped buying, what similar dealers in the same branch and channel buy that this dealer does not (untapped potential), and new launches they took. Give the dealer's name as said (spelling can be rough) or a code. Payments, pending orders, stock, schemes, complaints and visit notes are not in the data.",
    inputSchema: { dealer: z.string().describe("Dealer name as said, or a dealer code") },
  }, ({ dealer }, { info, d, s, e }) => {
    const f = findDealer(d, s, dealer);
    if (!f.codes) return { answer: { found: false, ...f }, receipt: rcpt(key, "dealer_snapshot", info, {}) };
    const inC = `customer_code IN (${f.codes.map(() => "?").join(",")})`, C = f.codes;
    const l12 = add(e, -364), p12 = ly(l12), m0 = monthStart(e), l3 = monthStart(e, 3), l6 = monthStart(e, 6);
    const t = d.prepare(`SELECT MAX(branch) AS branch, MAX(channel) AS channel,
        SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS r12, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS p12,
        SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS l3, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS l3ly,
        SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS mtd, SUM(CASE WHEN d >= ? AND d <= ? THEN r ELSE 0 END) AS mtdly
      FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where}`).get(l12, p12, l12, l3, m0, ly(l3), ly(m0), m0, ly(m0), ly(e), ...C, p12, ...s.args);
    const months = d.prepare(`SELECT d / 100 AS ym, SUM(r) AS r FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where} GROUP BY d / 100 ORDER BY ym`).all(...C, monthStart(e, 12), ...s.args);
    const days = d.prepare(`SELECT d FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where} GROUP BY d HAVING SUM(r) > 0 ORDER BY d`).all(...C, p12, ...s.args).map((x) => x.d);
    const gaps = days.slice(1).map((x, i) => daysBetween(days[i], x)), last = days.at(-1);
    const wd = {}; for (const x of days.filter((x) => x >= l12)) { const k = D(x).getUTCDay(); wd[k] = (wd[k] || 0) + 1; }
    const wdays = Object.entries(wd).sort((a, b) => b[1] - a[1]), totalDays = days.filter((x) => x >= l12).length;
    const products = d.prepare(`SELECT product_code AS code, MAX(product) AS product, MAX(category) AS category, SUM(r) AS r, SUM(CASE WHEN d >= ? THEN q ELSE 0 END) AS q6 FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where} GROUP BY product_code ORDER BY r DESC LIMIT 8`).all(l6, ...C, l12, ...s.args);
    const cats = d.prepare(`SELECT category, SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS r, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS l3, SUM(CASE WHEN d >= ? AND d < ? THEN r ELSE 0 END) AS l3ly FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where} GROUP BY category ORDER BY r DESC`).all(l12, l3, m0, ly(l3), ly(m0), ...C, p12, ...s.args).filter((x) => x.r > 0 || x.l3ly > 0);
    const stopped = d.prepare(`SELECT MAX(product) AS product, MAX(category) AS category, SUM(r) AS r, COUNT(DISTINCT d / 100) AS months, MAX(d) AS last_d FROM v WHERE ${inC} AND d >= ? AND org = 'DOM' AND r > 0${s.where}
      GROUP BY product_code HAVING COUNT(DISTINCT d / 100) >= 3 AND MAX(d) < ? ORDER BY r DESC LIMIT 5`).all(...C, l12, ...s.args, add(e, -90));
    // Similar dealers: same branch and channel, 0.4 to 2.5 times this dealer's size. Shares only, never their numbers.
    const peers = t.branch ? d.prepare(`SELECT customer_code AS code, SUM(r) AS r FROM v WHERE branch = ? AND channel IS ? AND d >= ? AND org = 'DOM' AND customer_code NOT IN (${C.map(() => "?").join(",")}) GROUP BY customer_code HAVING SUM(r) BETWEEN ? AND ?`)
      .all(t.branch, t.channel, l12, ...C, t.r12 * 0.4, t.r12 * 2.5) : [];
    let gapsVsPeers = [], peerProducts = [], potential = null;
    if (peers.length >= 3 && t.r12 > 0) {
      const pc = peers.map((x) => x.code), pin = `customer_code IN (${pc.map(() => "?").join(",")})`;
      const pcat = d.prepare(`SELECT customer_code AS code, category, SUM(r) AS r FROM v WHERE ${pin} AND d >= ? AND org = 'DOM' GROUP BY customer_code, category`).all(...pc, l12);
      const ptot = new Map(peers.map((x) => [x.code, x.r])), share = {};
      for (const r of pcat) (share[r.category] ||= []).push(Math.max(0, r.r) / ptot.get(r.code));
      const mine = Object.fromEntries(cats.map((c) => [c.category, Math.max(0, c.r) / t.r12]));
      gapsVsPeers = Object.entries(share).map(([cat, a]) => { const sh = a.reduce((x, y) => x + y, 0) / peers.length; return { category: cat, similar_dealers_share_pct: round(sh * 100, 1), this_dealer_share_pct: round((mine[cat] || 0) * 100, 1), worth_lakh_a_year: lakh(Math.max(0, sh - (mine[cat] || 0)) * t.r12), dealers_buying_pct: round((a.filter((v) => v > 0).length / peers.length) * 100) }; })
        .filter((g) => g.similar_dealers_share_pct >= 4 && g.this_dealer_share_pct < g.similar_dealers_share_pct / 2).sort((a, b) => b.worth_lakh_a_year - a.worth_lakh_a_year).slice(0, 4);
      const bought = new Set(d.prepare(`SELECT DISTINCT product_code AS p FROM v WHERE ${inC} AND d >= ? AND org = 'DOM'${s.where}`).all(...C, p12, ...s.args).map((x) => x.p));
      peerProducts = d.prepare(`SELECT product_code AS p, MAX(product) AS product, MAX(category) AS category, COUNT(DISTINCT customer_code) AS n FROM v WHERE ${pin} AND d >= ? AND org = 'DOM' AND r > 0 GROUP BY product_code ORDER BY n DESC LIMIT 60`).all(...pc, add(e, -180))
        .filter((x) => !bought.has(x.p) && x.n / peers.length >= 0.4).slice(0, 5).map((x) => ({ product: x.product, category: x.category, similar_dealers_buying_pct: round((x.n / peers.length) * 100) }));
      const sizes = peers.map((x) => x.r).sort((a, b) => a - b), top = sizes[Math.floor(sizes.length * 0.75)];
      potential = { similar_dealers: peers.length, this_dealer_rank_pct_from_top: round((sizes.filter((v) => v > t.r12).length / peers.length) * 100), top_quarter_starts_at_lakh: lakh(top), gap_to_top_quarter_lakh: lakh(Math.max(0, top - t.r12)) };
    }
    const L = launches(d), lc = L.map((x) => x.code), lf = new Map(L.map((x) => [x.code, x]));
    const took = lc.length ? d.prepare(`SELECT product_code AS p, MIN(d) AS d, SUM(q) AS q FROM v WHERE ${inC} AND product_code IN (${lc.map(() => "?").join(",")}) AND org = 'DOM' AND r > 0${s.where} GROUP BY product_code`).all(...C, ...lc, ...s.args) : [];
    return {
      answer: {
        found: true, dealer: f.name, codes: f.codes.length, name_match: f.sure ? "sure" : "closest match, check the name", branch: t.branch, channel: t.channel,
        last_12_months_lakh: lakh(t.r12), ...(p12 >= startOfCopy(d) ? { previous_12_months_lakh: lakh(t.p12), growth_12_months_pct: growth(t.r12, t.p12) } : { previous_12_months: "not comparable: the data starts in April 2025" }),
        last_3_full_months_lakh: lakh(t.l3), same_3_months_last_year_lakh: lakh(t.l3ly), growth_3_months_pct: growth(t.l3, t.l3ly),
        this_month_so_far_lakh: lakh(t.mtd), same_dates_last_year_lakh: lakh(t.mtdly),
        months: months.map((x) => ({ month: `${MONTH[x.ym % 100].slice(0, 3)} ${Math.floor(x.ym / 100)}`, lakh: lakh(x.r) })),
        last_order: iso(last), days_since_last_order: last ? daysBetween(last, e) : null, usual_days_between_orders: median(gaps.slice(-40)),
        usual_order_days: wdays.slice(0, 2).map(([k, v]) => `${WEEKDAY[k]} (${round((v / totalDays) * 100)}% of orders)`),
        top_products: products.map((p) => ({ product: p.product, category: p.category, last_12_months_lakh: lakh(p.r), usual_pieces_a_month: round(p.q6 / 6) })),
        categories: cats.slice(0, 8).map((c) => ({ category: c.category, share_pct: t.r12 ? round((Math.max(0, c.r) / t.r12) * 100, 1) : null, last_3_months_change_vs_last_year_pct: growth(c.l3, c.l3ly) })),
        stopped_buying: stopped.map((x) => ({ product: x.product, category: x.category, months_bought: x.months, last_bought: iso(x.last_d) })),
        compared_with_similar_dealers: potential, categories_similar_dealers_buy_more: gapsVsPeers, products_similar_dealers_buy_that_this_dealer_does_not: peerProducts,
        new_launches_taken: took.map((x) => ({ product: lf.get(x.p).name, launched: iso(lf.get(x.p).first_d), first_bought: iso(x.d), days_after_launch: daysBetween(lf.get(x.p).first_d, x.d), pieces_so_far: round(x.q) })).sort((a, b) => b.first_bought.localeCompare(a.first_bought)).slice(0, 6),
        new_launches_available: L.length,
      },
      receipt: rcpt(key, "dealer_snapshot", info, { compared_with: "Last 12 months against the 12 before; last 3 full months and this month against the same dates last year; similar dealers = same branch and channel, 0.4 to 2.5 times the size (shares only)" }),
    };
  });

  tool("category_mix", {
    title: "Categories and products",
    description: "Sales by product category for the caller's dealers against the same dates last year (growing or declining, share), and the top and bottom selling products: in one category when given, else the top and bottom 3 in each main category. Use it for 'which categories are growing', 'top 10 and bottom 10 SKUs category-wise', 'what is my product mix'.",
    inputSchema: { period: z.enum(PERIODS).default("QTD"), category: z.string().optional().describe("A category such as pressure cookers, cookware, mixer grinders"), n: z.number().int().min(3).max(15).default(10) },
  }, ({ period, category, n }, { info, d, s }) => {
    const w = win(period, info.data_as_of);
    const cats = d.prepare(`SELECT category, SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS cy, SUM(CASE WHEN d < ? THEN r ELSE 0 END) AS py FROM v WHERE ((d >= ? AND d < ?) OR (d >= ? AND d < ?)) AND org = 'DOM'${s.where} GROUP BY category`).all(w.cf, w.cf, w.cf, w.ct, w.pf, w.pt, ...s.args)
      .filter((x) => x.cy > 0 || x.py > 0).sort((a, b) => b.cy - a.cy);
    const tot = cats.reduce((t, x) => t + Math.max(0, x.cy), 0);
    const prods = (cat, k) => d.prepare(`SELECT MAX(product) AS product, SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? THEN q ELSE 0 END) AS q, SUM(CASE WHEN d < ? THEN r ELSE 0 END) AS py FROM v WHERE ((d >= ? AND d < ?) OR (d >= ? AND d < ?)) AND org = 'DOM' AND category = ?${s.where} GROUP BY product_code`).all(w.cf, w.cf, w.cf, w.cf, w.ct, w.pf, w.pt, cat, ...s.args)
      .filter((x) => x.cy > 0).sort((a, b) => b.cy - a.cy).map((x) => ({ product: x.product, this_period_lakh: lakh(x.cy), pieces: round(x.q), growth_pct: fair(w, d) ? growth(x.cy, x.py) : undefined }))
      .reduce((o, x, i, a) => { if (i < k) o.top.push(x); if (i >= Math.max(k, a.length - k)) o.bottom.unshift(x); return o; }, { top: [], bottom: [] });
    let pick = null;
    if (category) { const c = norm(category).replace(/s\b/g, ""); pick = cats.find((x) => norm(x.category).replace(/s\b/g, "").includes(c)) || cats.map((x) => ({ x, sc: dice(norm(x.category), norm(category)) })).sort((a, b) => b.sc - a.sc)[0]?.x; }
    return {
      answer: {
        period: w.label, ...(fair(w, d) ? {} : { comparison: "not comparable: the data starts in April 2025" }), categories: cats.slice(0, 14).map((x) => ({ category: x.category || "Uncategorised", this_period_lakh: lakh(x.cy), ...(fair(w, d) ? { same_dates_last_year_lakh: lakh(x.py), growth_pct: growth(x.cy, x.py) } : {}), share_pct: tot ? round((Math.max(0, x.cy) / tot) * 100, 1) : null })),
        products: pick ? { category: pick.category, ...prods(pick.category, n) } : cats.slice(0, 5).map((x) => ({ category: x.category, ...prods(x.category, 3) })),
        note: "Gas stoves, induction and mixer grinders sit inside the company's appliance categories (for example SMALL DOMESTIC APPLIANCES, COOKING, FOOD PREP). Bottom sellers are the lowest of the products that sold at all.",
      },
      receipt: rcpt(key, "category_mix", info, { compared_with: w.text }),
    };
  });

  tool("cross_sell", {
    title: "What sells together",
    description: "Which categories the caller's dealers buy together, and the dealers who buy one category but not a related one (upsell and cross-sell, combos and bundles). With a category (for example pressure cookers), lists the dealers who buy it but not the categories usually bought with it.",
    inputSchema: { category: z.string().optional(), n: z.number().int().min(3).max(20).default(10) },
  }, ({ category, n }, { info, d, s, e }) => {
    const l12 = add(e, -364);
    const rows = d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, category, SUM(r) AS r FROM v WHERE d >= ? AND org = 'DOM' AND r > 0${s.where} GROUP BY customer_code, category`).all(l12, ...s.args);
    const by = new Map(), names = new Map(); for (const x of rows) { if (!x.category) continue; (by.get(x.code) || by.set(x.code, new Map()).get(x.code)).set(x.category, x.r); names.set(x.code, x.name); }
    const dealers = [...by.keys()], count = {}; for (const m of by.values()) for (const c of m.keys()) count[c] = (count[c] || 0) + 1;
    const main = Object.entries(count).filter(([, k]) => k >= Math.max(3, dealers.length * 0.08)).map(([c]) => c);
    const pairs = [];
    for (const a of main) for (const b of main) if (a !== b) { const withA = dealers.filter((x) => by.get(x).has(a)); const both = withA.filter((x) => by.get(x).has(b)); pairs.push({ buy: a, also_buy: b, dealers_buying_first: withA.length, also_buy_pct: round((both.length / withA.length) * 100), missing: withA.length - both.length }); }
    let focus = null;
    if (category) {
      const c = main.concat(Object.keys(count)).map((x) => ({ x, sc: norm(x).includes(norm(category).replace(/s$/, "")) ? 1 : dice(norm(x), norm(category)) })).sort((a, b) => b.sc - a.sc)[0]?.x;
      const rel = pairs.filter((p) => p.buy === c).sort((a, b) => b.also_buy_pct - a.also_buy_pct).slice(0, 3);
      focus = { category: c, usually_bought_with: rel.map((p) => `${p.also_buy} (${p.also_buy_pct}% of its dealers)`),
        dealers_missing: rel.map((p) => ({ missing: p.also_buy, dealers: dealers.filter((x) => by.get(x).has(c) && !by.get(x).has(p.also_buy)).sort((a, b) => by.get(b).get(c) - by.get(a).get(c)).slice(0, n).map((x) => ({ dealer: names.get(x), [`${c.toLowerCase()}_last_12_months_lakh`]: lakh(by.get(x).get(c)) })) })) };
    }
    const strong = pairs.filter((p) => p.also_buy_pct >= 50 && p.missing > 0).sort((a, b) => b.missing * b.also_buy_pct - a.missing * a.also_buy_pct).slice(0, 8);
    return { answer: { dealers: dealers.length, strong_pairs_with_gaps: strong, focus, note: "Based on which categories each dealer bought in the last 12 months. A strong pair with dealers missing the second category is a cross-sell or combo opening." },
      receipt: rcpt(key, "cross_sell", info, { compared_with: "Last 12 months of invoices" }) };
  });

  tool("new_launches", {
    title: "New launches",
    description: "Products launched in the last months (first sold after the copy's first quarter and taken by 15+ dealers): when they launched, how many dealers took them, first-30-day pieces, how many dealers reordered within 60 days (sell-through proof), and the caller's dealers who took them first. With a dealer, that dealer's record on earlier launches (how many, how fast). With a product name, that launch only.",
    inputSchema: { product: z.string().optional(), dealer: z.string().optional(), months: z.number().int().min(2).max(18).default(9) },
  }, ({ product, dealer, months }, { info, d, s, e }) => {
    let L = launches(d).filter((x) => x.first_d >= monthStart(e, months));
    if (product) L = L.map((x) => ({ x, sc: nameScore(product, x.name) })).filter((v) => v.sc >= 0.6).sort((a, b) => b.sc - a.sc).slice(0, 3).map((v) => v.x);
    let only = null; if (dealer) { const f = findDealer(d, s, dealer); if (!f.codes) return { answer: { found: false, ...f }, receipt: rcpt(key, "new_launches", info, {}) }; only = f; }
    const out = L.sort((a, b) => b.first_d - a.first_d).slice(0, product ? 3 : 12).map((x) => {
      const rs = d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, MIN(d) AS first_d, COUNT(DISTINCT d) AS orders, SUM(CASE WHEN d < ? THEN q ELSE 0 END) AS q30, SUM(q) AS q FROM v WHERE product_code = ? AND org = 'DOM' AND r > 0${s.where} GROUP BY customer_code`).all(add(x.first_d, 30), x.code, ...s.args);
      const firstBy = new Map(rs.map((r) => [r.code, r.first_d]));
      const re = new Set(d.prepare("SELECT c, d FROM fact WHERE p = ? AND r > 0 AND o = 'DOM'").all(x.code).filter((f) => firstBy.has(f.c) && f.d > firstBy.get(f.c) && f.d <= add(firstBy.get(f.c), 60)).map((f) => f.c)).size;
      const mine = only ? rs.filter((r) => only.codes.includes(r.code)) : rs;
      return { product: x.name, category: x.category, launched: iso(x.first_d), dealers_company_wide: x.dealers, your_dealers_who_took_it: rs.length,
        your_first_30_days_pieces: round(rs.reduce((t, r) => t + r.q30, 0)), your_dealers_reordered_within_60_days: rs.length ? `${re} of ${rs.length}` : null,
        ...(only ? { this_dealer: mine[0] ? { first_bought: iso(mine[0].first_d), days_after_launch: daysBetween(x.first_d, mine[0].first_d), orders: mine[0].orders, pieces: round(mine[0].q) } : "not taken" }
          : { first_takers: rs.sort((a, b) => a.first_d - b.first_d).slice(0, 5).map((r) => ({ dealer: r.name, first_bought: iso(r.first_d), pieces: round(r.q) })) }) };
    });
    return { answer: { launches: out, dealer: only?.name, note: product && !out.length ? `No recent launch named like "${product}". Product facts such as selling points and dealer margins are not in the data.` : "Launches are worked out from first sale dates. Selling points, margins and launch schemes are not in the data." },
      receipt: rcpt(key, "new_launches", info, { compared_with: "From each product's first sale" }) };
  });

  // The festivals whose dates are fixed by the sun, so they can be named ahead without guessing; Diwali moves and has passed for this year.
  const nextFestival = (e) => { const y = Number(String(iso(e)).slice(0, 4)); const list = [];
    for (const yy of [y, y + 1]) list.push([`${yy}-01-14`, "Pongal and Sankranti"], [`${yy}-04-14`, "Tamil New Year and Vishu"], [`${yy}-12-25`, "Christmas and the new year"]);
    const today = String(iso(e)); const f = list.filter(([d]) => d > today).sort()[0]; return f ? { name: f[1], date: f[0] } : null; };
  tool("season_plan", {
    title: "The season ahead",
    description: "What sold in the coming weeks last year, for planning stock ahead of a festival or the wedding season: the categories and products that lead in that window, and the caller's dealers who bought most then (with their main products), flagging those who have not ordered lately. Default: the next 45 days.",
    inputSchema: { days: z.number().int().min(14).max(120).default(45), n: z.number().int().min(3).max(20).default(10) },
  }, ({ days, n }, { info, d, s, e }) => {
    const a = ly(add(e, 1)), b = ly(add(e, days + 1));
    const cats = d.prepare(`SELECT category, SUM(r) AS r FROM v WHERE d >= ? AND d < ? AND org = 'DOM'${s.where} GROUP BY category ORDER BY r DESC LIMIT 6`).all(a, b, ...s.args);
    const prods = d.prepare(`SELECT MAX(product) AS product, MAX(category) AS category, SUM(q) AS q, SUM(r) AS r FROM v WHERE d >= ? AND d < ? AND org = 'DOM'${s.where} GROUP BY product_code ORDER BY r DESC LIMIT 8`).all(a, b, ...s.args);
    const dl = d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, SUM(r) AS r FROM v WHERE d >= ? AND d < ? AND org = 'DOM'${s.where} GROUP BY customer_code ORDER BY r DESC LIMIT ?`).all(a, b, ...s.args, n);
    const lastOrder = (code) => d.prepare("SELECT MAX(d) AS d FROM fact WHERE c = ? AND r > 0").get(code).d;
    const main = (code) => d.prepare(`SELECT category FROM v WHERE customer_code = ? AND d >= ? AND d < ? GROUP BY category ORDER BY SUM(r) DESC LIMIT 2`).all(code, a, b).map((x) => x.category);
    const tot = cats.reduce((t, x) => t + x.r, 0);
    return { answer: { window_last_year: `${iso(a)} to ${iso(add(b, -1))}`, categories: cats.map((x) => ({ category: x.category, lakh: lakh(x.r), share_pct: tot ? round((x.r / tot) * 100) : null })),
        top_products: prods.map((x) => ({ product: x.product, category: x.category, pieces: round(x.q), lakh: lakh(x.r) })),
        dealers_to_stock_early: dl.map((x) => { const l = lastOrder(x.code); return { dealer: x.name, same_weeks_last_year_lakh: lakh(x.r), main_categories: main(x.code), last_order: iso(l), days_since_last_order: l ? daysBetween(l, e) : null }; }),
        next_festival: nextFestival(e),
        note: "From the same weeks last year. Festival dates move year to year (Diwali was 20 October 2025 and 8 November 2026). Talk about the festival in next_festival, not one that has passed." },
      receipt: rcpt(key, "season_plan", info, { compared_with: "The same weeks last year" }) };
  });

  tool("rep_rank", {
    title: "Where I stand among colleagues",
    description: "Where a salesperson stands among the salespeople of the same branch: sales per dealer, number of active dealers, and growth against the same dates last year, as a rank and the branch middle value. Other salespeople's numbers are never shown. For managers, the ranked list of salesperson codes in their area.",
    inputSchema: { period: z.enum(PERIODS).default("YTD") },
  }, ({ period }, { info, d, s, e }) => {
    const w = win(period, info.data_as_of);
    const branches = d.prepare(`SELECT DISTINCT branch FROM v WHERE d >= ? AND org = 'DOM'${s.where}`).all(w.cf, ...s.args).map((x) => x.branch).filter(Boolean);
    if (!branches.length) return { answer: { note: "No sales in the period for your key." }, receipt: rcpt(key, "rep_rank", info, {}) };
    const all = d.prepare(`SELECT tso, SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS cy, SUM(CASE WHEN d < ? THEN r ELSE 0 END) AS py, COUNT(DISTINCT CASE WHEN d >= ? AND r > 0 THEN customer_code END) AS dealers
      FROM v WHERE ((d >= ? AND d < ?) OR (d >= ? AND d < ?)) AND org = 'DOM' AND branch IN (${branches.map(() => "?").join(",")}) AND tso IS NOT NULL AND tso <> '' GROUP BY tso HAVING dealers >= 3`).all(w.cf, w.cf, w.cf, w.cf, w.ct, w.pf, w.pt, ...branches)
      .map((x) => ({ ...x, per: x.cy / x.dealers, g: growth(x.cy, x.py) }));
    const reps = key.reps || [];
    const rank = (k, x) => [...all].sort((a, b) => (b[k] ?? -1e9) - (a[k] ?? -1e9)).findIndex((y) => y.tso === x.tso) + 1;
    if (reps.length) {
      const me = all.filter((x) => reps.includes(x.tso));
      if (!me.length) return { answer: { note: "Too few dealers in the period to compare." }, receipt: rcpt(key, "rep_rank", info, {}) };
      const x = me[0];
      return { answer: { period: w.label, branch: branches.join(", "), salespeople_compared: all.length, your_sales_lakh: lakh(x.cy), your_active_dealers: x.dealers, your_sales_per_dealer_lakh: lakh(x.per), your_growth_pct: x.g,
          rank_sales_per_dealer: rank("per", x), rank_growth: rank("g", x), rank_active_dealers: rank("dealers", x),
          branch_middle: { sales_per_dealer_lakh: lakh(median(all.map((y) => y.per))), active_dealers: median(all.map((y) => y.dealers)), growth_pct: median(all.map((y) => y.g).filter((v) => v != null)) },
          note: "Ranks only; colleagues' numbers are not shown." }, receipt: rcpt(key, "rep_rank", info, { compared_with: w.text }) };
    }
    return { answer: { period: w.label, branches, salespeople: [...all].sort((a, b) => b.per - a.per).slice(0, 25).map((y, i) => ({ rank: i + 1, salesperson_code: y.tso, sales_lakh: lakh(y.cy), active_dealers: y.dealers, sales_per_dealer_lakh: lakh(y.per), growth_pct: y.g })) },
      receipt: rcpt(key, "rep_rank", info, { compared_with: w.text }) };
  });
}
