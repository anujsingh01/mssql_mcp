// Today: what needs action, what to keep an eye on and what is going well, for one person's key, worked out
// from the company's morning copy before anyone asks. The checks are shared by every company; what counts as
// important (thresholds, and what the company calls its customers) comes from the company's pack (companies/<id>/today.json).
// Every number comes from code. Each finding says how it was counted and carries a question for "Tell me more".
//   buildToday(key, { hide }) -> { as_of, synced_at, headline, action, watch, good, more, ms }
import * as local from "../src/local.js";
import { Blocked } from "../src/audit.js";
import pack from "../src/company.cjs";

export const DEFAULTS = {
  words: { customer: "customer", customers: "customers" },
  quiet: { lookback_days: 365, min_order_days: 6, rhythm_factor: 2.5, min_days_silent: 21, max_days_silent: 120, min_monthly_value: 50000 },
  back: { gap_days: 60, recent_days: 14, min_earlier_order_days: 3 },
  pace: { behind_pct: 95, ahead_pct: 105, min_gap: 1000000 },
  category: { min_change: 1000000, min_growth_pct: 10 },
  free: { jump_factor: 1.5, min_free_pieces: 500 },
  limits: { action: 3, watch: 3, good: 3 },
};
/** Shared defaults, overlaid by the company's own settings, section by section. */
export function loadRules() {
  let own = {};
  try { own = pack.json("today.json"); } catch {}
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = { ...v, ...(own[k] || {}) };
  return out;
}

// ---------- dates (the copy keeps them as 20261129) ----------
const toDate = (n) => new Date(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100));
const toInt = (dt) => dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
const addDays = (n, k) => toInt(new Date(toDate(n).getTime() + k * 86400000));
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
const pretty = (n) => toDate(n).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

// ---------- words ----------
const indian = (v) => Math.round(v).toLocaleString("en-IN");
export function money(v) {
  const a = Math.abs(v);
  if (a >= 1e7) return `₹${(a / 1e7).toFixed(a >= 1e9 ? 0 : 2)} crore`;
  if (a >= 1e5) return `₹${(a / 1e5).toFixed(1)} lakh`;
  return `₹${indian(a)}`;
}
const pct = (v) => `${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)}%`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const title = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** Every check for this key. A check the key's data cannot answer (a Blocked from the key filter) is left out. */
export function buildToday(key, { hide = [], rules = loadRules() } = {}) {
  const t0 = Date.now();
  const info = local.localInfo();
  if (!info) return { error: "The morning copy is not on this computer yet. Refresh the data first." };
  if ((key.toolset || "sales") !== "sales") return { as_of: info.data_as_of, unsupported: "Today covers sales for now. Supply and service checks come in a later step.", action: [], watch: [], good: [] };
  const db = local.openCopy();
  const asOf = Number(info.data_as_of.replace(/-/g, ""));
  const ctx = { key, db, asOf, rules, W: rules.words, found: [], hidden: new Set(hide) };
  const run = (fn) => { try { fn(ctx); } catch (e) { if (!(e instanceof Blocked)) throw e; } };
  let headline = null;
  run((c) => { headline = monthSoFar(c); });
  [customerRhythm, pace, categories, freeQuantity].forEach(run);
  const hidden = new Set(hide);
  const rank = (tone) => ctx.found.filter((f) => f.tone === tone && !hidden.has(f.id)).sort((a, b) => b.score - a.score);
  // At most three actions: if everything is urgent, nothing is. Extra actions wait under "keep an eye on".
  const actions = rank("action"), L = rules.limits;
  const action = actions.slice(0, L.action);
  const watch = [...actions.slice(L.action).map((f) => ({ ...f, tone: "watch" })), ...rank("watch")].sort((a, b) => b.score - a.score);
  const good = rank("good");
  return {
    as_of: info.data_as_of, synced_at: info.synced_at, headline,
    action, watch: watch.slice(0, L.watch), good: good.slice(0, L.good),
    more: { watch: Math.max(0, watch.length - L.watch), good: Math.max(0, good.length - L.good) },
    how: `Domestic sales under ${pack.company.name}'s sales rules, from the morning copy (sales up to ${pretty(asOf)}). Only what your key allows is used.`,
    ms: Date.now() - t0,
  };
}

// ---------- this month so far, against the same dates last year: the line at the top ----------
function monthSoFar({ key, asOf }) {
  const first = Math.floor(asOf / 100) * 100 + 1;
  const w = { params: { cf: first, ct: addDays(asOf, 1), pf: first - 10000, pt: addDays(asOf - 10000, 1) } };
  const s = local.summary(key, {}, w).domestic_revenue;
  const cy = s.this_period.rupees, g = s.growth_pct;
  return { text: `This month so far: ${money(cy)}${g == null ? "" : `, ${pct(g)} ${g >= 0 ? "more" : "less"} than the same dates last year`}.`, revenue: cy, growth_pct: g };
}

// ---------- customers: who has gone quiet against their own rhythm, and who has come back ----------
function customerRhythm({ key, db, asOf, rules, W, found, hidden }) {
  const Q = rules.quiet, B = rules.back;
  const s = local.scope(key, {}, true);
  const from = addDays(asOf, -Q.lookback_days);
  const rows = db.prepare(`SELECT customer_code AS c, MAX(customer) AS name, MAX(branch) AS branch, d, SUM(r) AS r FROM v
    WHERE d > ? AND d <= ? AND org = 'DOM' AND customer_code IS NOT NULL${s.where} GROUP BY customer_code, d HAVING SUM(r) > 0 ORDER BY customer_code, d`).all(from, asOf, ...s.args);
  const people = new Map();
  for (const x of rows) {
    let p = people.get(x.c);
    if (!p) people.set(x.c, (p = { code: x.c, name: x.name, branch: x.branch, days: [], total: 0 }));
    p.days.push(x.d); p.total += x.r; if (x.name) p.name = x.name;
  }
  // One business often has several codes (one per state or warehouse). A code that stops while another code
  // with the same name keeps ordering has moved its orders, not stopped buying, so it is not called quiet.
  const lastByName = new Map();
  for (const p of people.values()) { const k = norm(p.name); if (k) lastByName.set(k, Math.max(lastByName.get(k) || 0, p.days.at(-1))); }
  const quiet = [], back = [];
  const months = Q.lookback_days / 30.4;
  for (const p of people.values()) {
    const gaps = p.days.slice(1).map((d, i) => daysBetween(p.days[i], d));
    const last = p.days.at(-1), silent = daysBetween(last, asOf), monthly = p.total / months;
    if (p.days.length >= Q.min_order_days && monthly >= Q.min_monthly_value) {
      const usual = Math.max(1, median(gaps));
      const sibling = lastByName.get(norm(p.name)) || 0;
      const movedOn = sibling > last && daysBetween(sibling, asOf) < Q.min_days_silent;
      if (!movedOn && silent >= Math.max(Q.min_days_silent, Q.rhythm_factor * usual) && silent <= Q.max_days_silent) quiet.push({ ...p, usual, silent, last, monthly });
    }
    // Came back: a long gap, then an order in the last fortnight, from someone who had ordered regularly before.
    const lastGap = gaps.at(-1);
    if (silent <= B.recent_days && lastGap >= B.gap_days && p.days.length - 1 >= B.min_earlier_order_days && monthly >= Q.min_monthly_value / 2)
      back.push({ ...p, gap: lastGap, last, monthly });
  }
  // Several quiet codes of one business become one finding, with their worth added together.
  const merged = new Map();
  for (const q of quiet) {
    const k = norm(q.name) || q.code, m = merged.get(k);
    if (!m) merged.set(k, { ...q, branches: [q.branch].filter(Boolean) });
    else { m.monthly += q.monthly; if (q.last > m.last) Object.assign(m, { last: q.last, silent: q.silent, usual: q.usual }); if (q.branch && !m.branches.includes(q.branch)) m.branches.push(q.branch); }
  }
  // Customers the person marked Done or Not useful make room for the next ones.
  quiet.length = 0; quiet.push(...[...merged.values()].filter((q) => !hidden.has(`quiet:${q.code}`)).map((q) => ({ ...q, branch: q.branches.join(", ") })));
  quiet.sort((a, b) => b.monthly - a.monthly);
  for (const q of quiet.slice(0, 2)) found.push({
    id: `quiet:${q.code}`, tone: "action", kind: "quiet",
    title: `${title(q.name) || q.code} hasn't ordered for ${q.silent} days`,
    detail: `They usually order ${q.usual <= 1.5 ? "almost every day" : `every ${plural(Math.round(q.usual), "day", "days")}`}. Last order ${pretty(q.last)}${where(q.branches)}. Worth about ${money(q.monthly)} a month to you.`,
    how: `Compared with this ${W.customer}'s own ordering rhythm over the last ${Q.lookback_days} days (the usual gap between orders).`,
    score: q.monthly * 3, value: q.monthly, branches: q.branches,
    ask: `Tell me more about ${q.name || q.code}: why might they have stopped ordering? Show their sales by month for the last 12 months and what they used to buy.`,
  });
  const rest = quiet.slice(2);
  if (rest.length) {
    const sum = rest.reduce((t, x) => t + x.monthly, 0);
    found.push({
      id: `quiet-more:${rest.length}`, tone: "watch", kind: "quiet",
      title: `${plural(rest.length, `other regular ${W.customer} is`, `other regular ${W.customers} are`)} past their usual ordering rhythm`,
      detail: `Together worth about ${money(sum)} a month. The biggest: ${[...new Set(rest.map((x) => title(x.name) || x.code))].slice(0, 3).join(", ")}.`,
      how: `Each ${W.customer} compared with their own usual gap between orders.`,
      score: sum, value: sum,
      ask: `Which of my regular ${W.customers} have gone quiet, and how much were they worth each month?`,
    });
  }
  back.sort((a, b) => b.monthly - a.monthly);
  if (back.length) {
    const top = back[0];
    found.push({
      id: `back:${back.map((x) => x.code).slice(0, 5).join(",")}`, tone: "good", kind: "back",
      title: back.length === 1 ? `${title(top.name)} has started ordering again` : `${back.length} ${W.customers} who had stopped have started ordering again`,
      detail: `${title(top.name)} ordered on ${pretty(top.last)} after ${top.gap} days away${back.length > 1 ? `; also ${back.slice(1, 3).map((x) => title(x.name)).join(", ")}` : ""}.`,
      how: `An order in the last ${B.recent_days} days after a gap of ${B.gap_days} days or more.`,
      score: back.reduce((t, x) => t + x.monthly, 0), value: top.monthly,
      ask: `Show the sales of ${top.name} by month for the last 12 months.`,
    });
  }
}
const where = (b = []) => (!b.length ? "" : b.length <= 2 ? `, ${b.join(" and ")}` : `, ${b.slice(0, 2).join(", ")} and ${b.length - 2} more branches`);
const norm = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// ---------- pace: this month against budget (company-wide keys) or target (branch and region keys) ----------
function pace(ctx) {
  const { key } = ctx;
  const iso = `${String(ctx.asOf).slice(0, 4)}-${String(ctx.asOf).slice(4, 6)}-${String(ctx.asOf).slice(6)}`;
  const geographic = key.role === "branch" || (key.role === "scoped" && ((key.regions || []).length || (key.reps || []).length));
  if (!geographic) return budgetPace(ctx, iso);
  return targetPace(ctx, iso);
}
function judge(ctx, { id, who, pctTo, gap, whole, actual, daysLeft, versus, how, ask, size }) {
  const P = ctx.rules.pace;
  if (pctTo == null) return;
  const perDay = daysLeft > 0 && whole > actual ? ` To reach the full month, ${money((whole - actual) / daysLeft)} a day is needed for the last ${plural(daysLeft, "day", "days")}.` : "";
  if (pctTo < P.behind_pct && -gap >= P.min_gap) ctx.found.push({
    id, tone: size === "main" ? "action" : "watch", kind: "pace",
    title: `${who} ${who === "You" ? "are" : "is"} ${pct(100 - pctTo)} behind this month's ${versus}`,
    detail: `${money(-gap)} short of the ${versus} up to today (${pctTo.toFixed(1)}% achieved).${perDay}`,
    how, score: -gap, value: -gap, ask,
  });
  else if (pctTo >= P.ahead_pct && gap >= P.min_gap) ctx.found.push({
    id: id + ":ahead", tone: "good", kind: "pace",
    title: `${who} ${who === "You" ? "are" : "is"} at ${pctTo.toFixed(0)}% of this month's ${versus}`,
    detail: `${money(gap)} ahead of the ${versus} up to today.`,
    how, score: gap, value: gap, ask,
  });
}
function budgetPace(ctx, iso) {
  const { key } = ctx;
  const by = key.role === "scoped" && (key.segments || []).length ? "category" : "channel";
  const b = local.budgetVsActual(key, {}, "MTD", iso, null, by);
  const [y, m, d] = iso.split("-").map(Number), daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - d;
  const r = b.sales_revenue;
  const how = "Domestic sales revenue against the budget up to today (the month's budget spread evenly over its days).";
  judge(ctx, { id: "pace:budget", who: key.role === "scoped" ? "Your area" : "The company", size: "main", versus: "budget", how,
    pctTo: r.achievement_vs_budget_to_date_pct, gap: r.variance_vs_budget_to_date.rupees, whole: r.budget_whole_period.rupees, actual: r.actual.rupees, daysLeft,
    ask: `How are we doing against budget this month, by ${by}?` });
  for (const x of b.breakdown_furthest_behind_first || []) {
    const name = x[by]; if (!name) continue;
    const bud = x.revenue_budget_to_date_crore * 1e7, act = x.revenue_actual_crore * 1e7;
    judge(ctx, { id: `pace:budget:${by}:${name}`, who: by === "channel" ? `The ${name} channel` : title(name), size: "part", versus: "budget", how,
      pctTo: x.achievement_pct, gap: act - bud, whole: 0, actual: act, daysLeft: 0,
      ask: `Why is ${name} behind its budget this month? Show which ${by === "channel" ? ctx.W.customers : "products"} are short.` });
  }
}
function targetPace(ctx, iso) {
  const { key, db } = ctx;
  const how = "Domestic sales revenue against the planning target up to today (the month's target spread evenly over its days).";
  const t = local.targetProgress(key, {}, "revenue", "MTD", iso);
  const m = t.this_month;
  judge(ctx, { id: "pace:target", who: key.role === "branch" ? key.branches.join(" and ") : "Your area", size: "main", versus: "target", how,
    pctTo: t.achievement_vs_target_to_date_pct, gap: t.achieved.rupees - t.target_up_to_today.rupees, whole: m?.target.rupees || 0, actual: m?.achieved.rupees || 0, daysLeft: m?.days_left || 0,
    ask: "How am I doing against target this month, and what is needed per day?" });
  // A region key: each of its branches against its own target.
  if (key.role === "scoped" && (key.regions || []).length && !(key.reps || []).length) {
    const branches = db.prepare(`SELECT name FROM branch WHERE region IN (${key.regions.map(() => "?").join(",")})`).all(...key.regions).map((x) => x.name);
    for (const br of branches) {
      let x; try { x = local.targetProgress(key, { branch: br }, "revenue", "MTD", iso); } catch { continue; }
      if (!x.target_up_to_today.rupees) continue;
      judge(ctx, { id: `pace:target:${br}`, who: br, size: "part", versus: "target", how,
        pctTo: x.achievement_vs_target_to_date_pct, gap: x.achieved.rupees - x.target_up_to_today.rupees, whole: 0, actual: 0, daysLeft: 0,
        ask: `Why is ${br} behind its target this month? Show its biggest ${ctx.W.customers} against last year.` });
    }
  }
}

// ---------- product categories: this month against the same dates last year ----------
function categories({ key, asOf, rules, found }) {
  const C = rules.category;
  const first = Math.floor(asOf / 100) * 100 + 1;
  const w = { params: { cf: first, ct: addDays(asOf, 1), pf: first - 10000, pt: addDays(asOf - 10000, 1) } };
  const r = local.whyMoved(key, {}, w, "revenue", "category", 8);
  const how = "Domestic revenue this month so far, against the same dates last year.";
  const rows = r.biggest_causes.filter((x) => x.category && x.category !== "(not set)" && Math.abs(x.change) >= C.min_change && x.growth_pct != null && Math.abs(x.growth_pct) >= C.min_growth_pct);
  const down = rows.filter((x) => x.change < 0).sort((a, b) => a.change - b.change)[0];
  const up = rows.filter((x) => x.change > 0).sort((a, b) => b.change - a.change)[0];
  if (down) found.push({ id: `cat:down:${down.category}`, tone: "watch", kind: "category",
    title: `${title(down.category)} sales are ${pct(down.growth_pct)} down on last year`, detail: `${money(-down.change)} less than the same dates last year (${money(down.this_period)} against ${money(down.last_year)}).`,
    how, score: -down.change, value: -down.change, ask: `Why are ${title(down.category)} sales down this month against last year? Which products and channels?` });
  if (up) found.push({ id: `cat:up:${up.category}`, tone: "good", kind: "category",
    title: `${title(up.category)} sales are ${pct(up.growth_pct)} up on last year`, detail: `${money(up.change)} more than the same dates last year (${money(up.this_period)} against ${money(up.last_year)}).`,
    how, score: up.change, value: up.change, ask: `What is driving the growth in ${title(up.category)} this month?` });
}

// ---------- free quantity: a sudden jump in what is given free, against the last three months ----------
function freeQuantity({ key, db, asOf, rules, found }) {
  const F = rules.free;
  const s = local.scope(key, {}, true);
  const first = Math.floor(asOf / 100) * 100 + 1;
  const before = Math.floor(addDays(first, -92) / 100) * 100 + 1; // the three whole months before this one
  const rows = db.prepare(`SELECT branch, SUM(CASE WHEN d >= ? THEN fq ELSE 0 END) AS fq_now, SUM(CASE WHEN d >= ? THEN q ELSE 0 END) AS q_now,
      SUM(CASE WHEN d < ? THEN fq ELSE 0 END) AS fq_before, SUM(CASE WHEN d < ? THEN q ELSE 0 END) AS q_before
    FROM v WHERE d >= ? AND d <= ? AND org = 'DOM' AND branch IS NOT NULL${s.where} GROUP BY branch`).all(first, first, first, first, before, asOf, ...s.args);
  const jumps = rows.map((x) => ({ ...x, now: x.q_now ? x.fq_now / x.q_now : 0, was: x.q_before ? x.fq_before / x.q_before : 0 }))
    .filter((x) => x.fq_now >= F.min_free_pieces && x.was > 0 && x.now >= F.jump_factor * x.was)
    .sort((a, b) => b.fq_now - a.fq_now);
  if (!jumps.length) return;
  const top = jumps[0];
  found.push({ id: `free:${top.branch}`, tone: "watch", kind: "free",
    title: `Free quantity in ${top.branch} is ${(top.now / top.was).toFixed(1)} times its usual share`,
    detail: `${indian(top.fq_now)} pieces given free this month, ${(top.now * 100).toFixed(1)}% of pieces sold, against ${(top.was * 100).toFixed(1)}% over the last three months.${jumps.length > 1 ? ` Also up: ${jumps.slice(1, 3).map((x) => x.branch).join(", ")}.` : ""}`,
    how: "Free pieces as a share of pieces sold this month, against the three whole months before.",
    score: top.fq_now * 100, value: top.fq_now, ask: `Which ${rules.words.customers} and products got the most free quantity in ${top.branch} this month?` });
}
