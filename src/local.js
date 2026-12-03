// Answers the five sales questions from the company's morning copy (data/companies/<id>/local.sqlite) instead of SQL Server.
// Same rules, same shapes as certified.js; about a second instead of ten to twenty.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Blocked } from "./audit.js";
import { round, growth, crore } from "./golden.js";
import pack from "./company.cjs";

process.removeAllListeners("warning"); // node:sqlite prints an "experimental" notice on stderr
const { DatabaseSync } = await import("node:sqlite");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = process.env.VAANI_LOCAL_DB || pack.data("local.sqlite"); // this company's copy only

let db = null, openedMtime = 0;
function open() {
  if (!fs.existsSync(FILE)) return null;
  const m = fs.statSync(FILE).mtimeMs;
  if (!db || m !== openedMtime) { try { db?.close(); } catch {} db = new DatabaseSync(FILE, { readOnly: true }); openedMtime = m; }
  return db;
}
/** The open copy itself, for checks that need their own queries (today/). Null when there is no copy. */
export const openCopy = () => open();
/** What the copy holds: { data_as_of, synced_at } or null when there is no copy. */
export function localInfo() {
  const d = open(); if (!d) return null;
  const rows = d.prepare("SELECT k, v FROM meta").all();
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  return { data_as_of: m.data_as_of, synced_at: m.synced_at, from: m.from };
}
/** A copy made in the last 20 hours is as current as the database (sales load once a night). */
export function localIsFresh() {
  const i = localInfo(); if (!i) return false;
  return Date.now() - new Date(i.synced_at).getTime() < 20 * 3600 * 1000;
}

// ---------- the key's row filter, for the copy ----------
const BRANCH_UNIVERSE = "region IN ('South','East','North','West') AND branch NOT IN ('SO US','SO Non-US')";
// The branch master puts the two export sales offices in the South; the dashboard keeps them out of every region.
const NOT_EXPORT_OFFICES = "IFNULL(branch, '') NOT IN ('SO US','SO Non-US')";
export function scope(key, f = {}, needDetail) {
  const parts = [], args = [];
  const inList = (col, vals) => { parts.push(`${col} IN (${vals.map(() => "?").join(",")})`); args.push(...vals); };
  const { branch, region, channel } = f;
  if (key.role === "branch") {
    const mine = key.branches.map((b) => b.toLowerCase());
    if (branch && !mine.includes(branch.toLowerCase())) throw new Blocked(`Your key covers ${key.branches.join(", ")} only. ${branch} is outside it.`, "Ask branch_rank to see where your branch stands among all branches, without seeing their numbers.");
    if (region) throw new Blocked(`Your key covers ${key.branches.join(", ")} only, not a whole region.`, "Ask branch_rank to compare your branch with the others without seeing their numbers.");
    inList("branch", key.branches);
  } else {
    if (key.role === "scoped") {
      const check = (field, asked, label) => {
        const vals = key[field] || []; if (!vals.length) return;
        if (asked && !vals.map((v) => v.toLowerCase()).includes(asked.toLowerCase())) throw new Blocked(`Your key covers ${label} ${vals.join(", ")} only. ${asked} is outside it.`, "Ask about your own area, or ask branch_rank to compare branches within it.");
      };
      check("regions", region, "the region"); check("channels", channel, "the channels");
      if ((key.regions || []).length) { inList("region", key.regions); parts.push(NOT_EXPORT_OFFICES); }
      if ((key.channels || []).length) inList("channel", key.channels);
      if ((key.segments || []).length) inList("segment", key.segments);
      if ((key.reps || []).length) inList("tso", key.reps);
    }
    if (branch) { parts.push("branch = ?"); args.push(branch); }
    if (region) { parts.push("region = ?", NOT_EXPORT_OFFICES); args.push(region); }
  }
  if (channel) { parts.push("channel = ?"); args.push(channel); }
  const detail = needDetail || (key.role === "scoped" && (key.reps || []).length > 0);
  return { where: parts.length ? " AND " + parts.join(" AND ") : "", args, table: detail ? "v" : "cube" };
}
const W = (w) => [Number(w.params.cf), Number(w.params.ct), Number(w.params.pf), Number(w.params.pt)];
const IN_W = "((d >= ? AND d < ?) OR (d >= ? AND d < ?))";
const money = (v) => ({ rupees: round(v), crore: crore(v) });
const MEASURE = { quantity: "q", revenue: "r" };
const DIM = { channel: "channel", category: "category", segment: "segment", region: "CASE WHEN branch IN ('SO US','SO Non-US') THEN 'Export offices' ELSE region END", branch: "branch", product: "product", customer: "customer_code" };

export function summary(key, f, w) {
  const d = open(); const s = scope(key, f, false); const [cf, ct, pf, pt] = W(w);
  const x = d.prepare(`SELECT SUM(CASE WHEN d >= ? THEN q ELSE 0 END) AS q_cy, SUM(CASE WHEN d >= ? THEN 0 ELSE q END) AS q_py,
      SUM(CASE WHEN d >= ? THEN r ELSE 0 END) AS r_cy, SUM(CASE WHEN d >= ? THEN 0 ELSE r END) AS r_py
    FROM ${s.table} WHERE ${IN_W}${s.where}`).get(cf, cf, cf, cf, cf, ct, pf, pt, ...s.args);
  return {
    pieces: { this_period: round(x.q_cy), same_dates_last_year: round(x.q_py), growth_pct: growth(x.q_cy, x.q_py) },
    domestic_revenue: { this_period: money(x.r_cy), same_dates_last_year: money(x.r_py), growth_pct: growth(x.r_cy, x.r_py) },
    filters_applied: f,
  };
}

export function whyMoved(key, f, w, measure, by, top) {
  const d = open(); const detail = by === "product" || by === "customer"; const s = scope(key, f, detail); const [cf, ct, pf, pt] = W(w);
  const m = MEASURE[measure], dim = DIM[by], dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  const name = by === "customer" ? "MAX(customer)" : `MAX(${dim})`;
  const base = `FROM ${s.table} WHERE ${IN_W}${dom}${s.where}`;
  const args = [cf, ct, pf, pt, ...s.args];
  const tot = d.prepare(`SELECT SUM(CASE WHEN d >= ? THEN ${m} ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? THEN 0 ELSE ${m} END) AS py ${base}`).get(cf, cf, ...args);
  const rows = d.prepare(`SELECT ${name} AS name, SUM(CASE WHEN d >= ? THEN ${m} ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? THEN 0 ELSE ${m} END) AS py ${base}
    GROUP BY ${dim} ORDER BY ABS(SUM(CASE WHEN d >= ? THEN ${m} ELSE 0 END) - SUM(CASE WHEN d >= ? THEN 0 ELSE ${m} END)) DESC LIMIT ?`).all(cf, cf, ...args, cf, cf, top);
  const items = rows.map((x) => ({ [by]: x.name ?? "(not set)", this_period: round(x.cy), last_year: round(x.py), change: round(x.cy - x.py), growth_pct: growth(x.cy, x.py) }));
  const listed = items.reduce((t, x) => t + x.change, 0), change = round(tot.cy - tot.py);
  return {
    measure: measure === "revenue" ? "domestic revenue (rupees)" : "pieces",
    total: { this_period: round(tot.cy), last_year: round(tot.py), change, growth_pct: growth(tot.cy, tot.py) },
    biggest_causes: items, everything_else: round(change - listed),
  };
}

export function branchRank(key, w, measure) {
  const d = open(); const m = MEASURE[measure]; const [cf, ct, pf, pt] = W(w);
  const slice = key.role === "scoped" ? scope(key, {}, false) : { where: "", args: [], table: "cube" };
  const dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  return d.prepare(`SELECT branch, MAX(region) AS region, SUM(CASE WHEN d >= ? THEN ${m} ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? THEN 0 ELSE ${m} END) AS py
    FROM ${slice.table} WHERE ${IN_W}${dom} AND ${BRANCH_UNIVERSE}${slice.where} GROUP BY branch`).all(cf, cf, cf, ct, pf, pt, ...slice.args);
}

export function topList(key, f, w, measure, kind, n) {
  const d = open(); const s = scope(key, f, true); const [cf, ct, pf, pt] = W(w);
  const m = MEASURE[measure], dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  const dim = kind === "customers" ? "customer_code" : "product", name = kind === "customers" ? "MAX(customer)" : "MAX(product)";
  return d.prepare(`SELECT ${dim} AS code, ${name} AS name, SUM(CASE WHEN d >= ? THEN ${m} ELSE 0 END) AS cy, SUM(CASE WHEN d >= ? THEN 0 ELSE ${m} END) AS py
    FROM v WHERE ${IN_W}${dom}${s.where} GROUP BY ${dim} ORDER BY cy DESC LIMIT ?`).all(cf, cf, cf, ct, pf, pt, ...s.args, n);
}

export function lostCustomers(key, f, { qs, lb, en, minm, n }) {
  const d = open(); const s = scope(key, f, true);
  const [Q, L, E] = [qs, lb, en].map(Number);
  return d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, MAX(branch) AS branch, MAX(channel) AS channel,
      COUNT(DISTINCT CASE WHEN d < ? THEN d / 100 END) AS active_months, SUM(CASE WHEN d < ? THEN rp ELSE 0 END) / 12.0 AS avg_monthly, MAX(d) AS last_d
    FROM v WHERE d >= ? AND d < ? AND org = 'DOM' AND np > 0${s.where}
    GROUP BY customer_code HAVING COUNT(DISTINCT CASE WHEN d < ? THEN d / 100 END) >= ? AND MAX(d) < ?
    ORDER BY avg_monthly DESC LIMIT ?`).all(Q, Q, L, E, ...s.args, Q, minm, Q, n)
    .map((x) => ({ ...x, last_purchase: `${String(x.last_d).slice(0, 4)}-${String(x.last_d).slice(4, 6)}-${String(x.last_d).slice(6, 8)}` }));
}

// ---------- trend and forecast (copy only) ----------
/** Month-by-month totals for the last `months` months, each with the same month last year. */
export function trend(key, f, measure, months, asOf) {
  const d = open(); const s = scope(key, f, false); const m = MEASURE[measure];
  const dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  const end = Number(asOf.replace(/-/g, ""));
  const rows = d.prepare(`SELECT d / 100 AS ym, SUM(${m}) AS v FROM ${s.table} WHERE d <= ?${dom}${s.where} GROUP BY d / 100 ORDER BY ym`).all(end, ...s.args);
  const by = new Map(rows.map((x) => [x.ym, x.v]));
  const last = rows.slice(-months);
  // The current month is only partly over: compare it with the same dates last year, never the whole month.
  const curYm = Math.floor(end / 100), day = end % 100;
  const lyPartial = d.prepare(`SELECT SUM(${m}) AS v FROM ${s.table} WHERE d >= ? AND d <= ?${dom}${s.where}`).get((curYm - 100) * 100 + 1, (curYm - 100) * 100 + day, ...s.args).v;
  return last.map((x) => {
    const ly = x.ym === curYm ? lyPartial : by.get(x.ym - 100);
    return { month: `${String(x.ym).slice(0, 4)}-${String(x.ym).slice(4)}`, value: round(x.v), same_month_last_year: ly == null ? null : round(ly), growth_pct: ly ? growth(x.v, ly) : null,
      ...(x.ym === curYm ? { partial: `1 to ${day} only, compared with the same dates last year` } : {}) };
  });
}

/** Day by day for the last `days` days up to asOf: each day against the same weekday a week before and the same
 *  date last year. A single day swings with the weekday, holidays and billing runs, so both are given.
 *  inProgress: the date the copy was made (India time); that day is only partly billed. */
export function daily(key, f, measure, days, asOf, inProgress) {
  const d = open(); const s = scope(key, f, false); const m = MEASURE[measure];
  const dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  const end = new Date(asOf + "T00:00:00Z");
  const iso = (x) => x.toISOString().slice(0, 10), num = (x) => Number(iso(x).replace(/-/g, ""));
  const back = (x, n) => new Date(x.getTime() - n * 86400000);
  const ly = (x) => { const y = new Date(x); y.setUTCFullYear(y.getUTCFullYear() - 1); return y; };
  const first = back(end, days - 1);
  const rows = d.prepare(`SELECT d, SUM(${m}) AS v FROM ${s.table} WHERE ((d >= ? AND d <= ?) OR (d >= ? AND d <= ?))${dom}${s.where} GROUP BY d`)
    .all(num(back(first, 7)), num(end), num(ly(first)), num(ly(end)), ...s.args);
  const by = new Map(rows.map((x) => [x.d, x.v]));
  const val = (x) => by.get(num(x)) ?? 0;
  // A day compared with a near-empty day (a Sunday, a holiday) gives silly percentages like +17,000%: none then.
  let sum = 0; for (let i = 0; i < days; i++) sum += val(back(end, i));
  const small = 0.1 * (sum / days);
  const pct = (v, base) => base > small && base > 0 ? growth(v, base) : null;
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const x = back(end, i), wk = back(x, 7), y = ly(x), v = val(x);
    out.push({ date: iso(x), weekday: x.toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" }), value: round(v),
      same_weekday_last_week: round(val(wk)), vs_last_week_pct: pct(v, val(wk)),
      same_date_last_year: round(val(y)), vs_last_year_pct: pct(v, val(y)),
      ...(inProgress && iso(x) >= inProgress ? { in_progress: "today, still being billed: not a full day yet" } : {}) });
  }
  return out;
}

/** Where this month will land: last year's full month scaled by this year's pace so far, and a simple run-rate. */
export function forecast(key, f, measure, asOf) {
  const d = open(); const s = scope(key, f, false); const m = MEASURE[measure];
  const dom = measure === "revenue" ? " AND org = 'DOM'" : "";
  const [y, mo, day] = asOf.split("-").map(Number);
  const ymd = (Y, M, D) => Y * 10000 + M * 100 + D;
  const daysIn = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const sum = (a, b) => d.prepare(`SELECT SUM(${m}) AS v FROM ${s.table} WHERE d >= ? AND d <= ?${dom}${s.where}`).get(a, b, ...s.args).v || 0;
  const cyMtd = sum(ymd(y, mo, 1), ymd(y, mo, day));
  const lyMtd = sum(ymd(y - 1, mo, 1), ymd(y - 1, mo, day));
  const lyFull = sum(ymd(y - 1, mo, 1), ymd(y - 1, mo, 31));
  const byShape = lyMtd ? lyFull * (cyMtd / lyMtd) : null;
  const runRate = (cyMtd / day) * daysIn;
  return {
    month: `${y}-${String(mo).padStart(2, "0")}`, days_gone: day, days_in_month: daysIn,
    so_far: round(cyMtd), same_dates_last_year: round(lyMtd), last_year_full_month: round(lyFull),
    forecast_using_last_years_pattern: byShape == null ? null : round(byShape),
    forecast_using_daily_run_rate: round(runRate),
    forecast_growth_vs_last_year_pct: byShape == null ? null : growth(byShape, lyFull),
    note: "Two estimates: last year's end-of-month pattern scaled to this year's pace, and a flat daily run-rate. Festive dates (Diwali) can make either one off; the business memory says when.",
  };
}

// ---------- targets (planning targets from SalesTargetsFY27, held in the copy) ----------
/** Progress against target for a period, with what is still needed per day. Domestic sales only. */
/** The 8 "Variance vs Budget" KPIs: actual domestic sales against the budget (BUDGET_WIP) for a period.
 *  The budget is national, by channel and product, so it can be cut by channel, segment or budget category, not by branch. */
export function budgetVsActual(key, f, period, asOf, category, by) {
  const d = open();
  if (key.role === "branch" || f.branch || f.region || (key.role === "scoped" && ((key.regions || []).length || (key.reps || []).length)))
    throw new Blocked("The budget is set for the whole company by channel and product. It has no split by branch, region or sales rep.", "Ask target_progress for your branch or region's planning target instead.");
  // Channels and segments: what the key allows, narrowed by the request.
  const pick = (allowed, asked, label) => {
    if (!asked) return allowed?.length ? allowed : null;
    if (allowed?.length && !allowed.map((x) => x.toLowerCase()).includes(asked.toLowerCase())) throw new Blocked(`Your key covers ${label} ${allowed.join(", ")} only. ${asked} is outside it.`, "Ask about your own area.");
    return [asked];
  };
  const channels = pick(key.role === "scoped" ? key.channels : null, f.channel, "the channels");
  const segments = pick(key.role === "scoped" ? key.segments : null, f.segment, "the segments");
  const cats = category ? [category.toUpperCase()] : null;
  // Months of the period (financial year from April) and the share of the current month gone.
  const [y, m, day] = asOf.split("-").map(Number);
  const fyStart = m >= 4 ? y : y - 1, months = [];
  const addMonths = (fy, fm, n) => { for (let i = 0; i < n; i++) months.push((fy + Math.floor((fm - 1 + i) / 12)) * 100 + ((fm - 1 + i) % 12) + 1); };
  if (period === "MTD") addMonths(y, m, 1);
  else if (period === "QTD") addMonths(y, m - ((m - 1) % 3), ((m - 1) % 3) + 1);
  else if (period === "YTD") addMonths(fyStart, 4, ((m - 4 + 12) % 12) + 1);
  else addMonths(fyStart, 4, 12);
  const cur = y * 100 + m, share = day / new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Budget rows joined to the product list for segment and budget category.
  const bf = [], ba = [];
  const list = (col, vals) => { if (vals) { bf.push(`${col} IN (${vals.map(() => "?").join(",")})`); ba.push(...vals); } };
  list("b.channel", channels); list("pr.segment", segments); list("pr.bcat", cats);
  const bSum = (yms) => (yms.length ? d.prepare(`SELECT SUM(b.qty) AS q, SUM(b.free) AS fq, SUM(b.value) AS r FROM budget b LEFT JOIN product pr ON pr.code = b.product
      WHERE b.ym IN (${yms.map(() => "?").join(",")})${bf.length ? " AND " + bf.join(" AND ") : ""}`).get(...yms, ...ba) : { q: 0, fq: 0, r: 0 });
  const whole = bSum(months), pastB = bSum(months.filter((x) => x < cur)), curB = months.includes(cur) ? bSum([cur]) : { q: 0, fq: 0, r: 0 };
  const toDate = { q: (pastB.q || 0) + (curB.q || 0) * share, fq: (pastB.fq || 0) + (curB.fq || 0) * share, r: (pastB.r || 0) + (curB.r || 0) * share };
  // Actual domestic sales in the same months, under the golden rules and the same filters.
  const af = [], aa = [];
  const alist = (col, vals) => { if (vals) { af.push(`${col} IN (${vals.map(() => "?").join(",")})`); aa.push(...vals); } };
  alist("channel", channels); alist("segment", segments); alist("bcat", cats);
  const act = d.prepare(`SELECT SUM(q) AS q, SUM(fq) AS fq, SUM(r) AS r FROM v WHERE d >= ? AND d <= ? AND org = 'DOM'${af.length ? " AND " + af.join(" AND ") : ""}`)
    .get(months[0] * 100 + 1, Number(asOf.replace(/-/g, "")), ...aa);
  const pct = (a, b) => (b ? round((a / b) * 100, 1) : null);
  const money = (v) => ({ rupees: round(v), crore: crore(v) });
  const kpi = (actual, budgetWhole, budgetToDate, fmt) => ({ actual: fmt(actual), budget_whole_period: fmt(budgetWhole), budget_up_to_today: fmt(budgetToDate),
    achievement_vs_budget_to_date_pct: pct(actual, budgetToDate), achievement_vs_whole_period_pct: pct(actual, budgetWhole),
    variance_vs_budget_to_date: fmt(actual - budgetToDate), variance_vs_whole_period: fmt(actual - budgetWhole) });
  const q = act.q || 0, fq = act.fq || 0, r = act.r || 0;
  // Optional breakdown: each channel, segment or budget category against its own budget, furthest behind first.
  let breakdown = null;
  if (by) {
    const bcol = { channel: "b.channel", segment: "pr.segment", category: "pr.bcat" }[by], acol = { channel: "channel", segment: "segment", category: "bcat" }[by];
    const gb = (yms) => Object.fromEntries(d.prepare(`SELECT ${bcol} AS k, SUM(b.qty) AS q, SUM(b.value) AS r FROM budget b LEFT JOIN product pr ON pr.code = b.product
      WHERE b.ym IN (${yms.map(() => "?").join(",") || "0"})${bf.length ? " AND " + bf.join(" AND ") : ""} GROUP BY ${bcol}`).all(...yms, ...ba).map((x) => [x.k, x]));
    const past = gb(months.filter((x) => x < cur)), now = months.includes(cur) ? gb([cur]) : {};
    const acts = Object.fromEntries(d.prepare(`SELECT ${acol} AS k, SUM(q) AS q, SUM(r) AS r FROM v WHERE d >= ? AND d <= ? AND org = 'DOM'${af.length ? " AND " + af.join(" AND ") : ""} GROUP BY ${acol}`)
      .all(months[0] * 100 + 1, Number(asOf.replace(/-/g, "")), ...aa).map((x) => [x.k, x]));
    const names = [...new Set([...Object.keys(past), ...Object.keys(now), ...Object.keys(acts)])].filter((k) => k && k !== "null");
    breakdown = names.map((k) => {
      const bud = (past[k]?.r || 0) + (now[k]?.r || 0) * share, a = acts[k]?.r || 0;
      return { [by]: k, revenue_actual_crore: crore(a), revenue_budget_to_date_crore: crore(bud), achievement_pct: pct(a, bud), variance_crore: crore(a - bud),
        quantity_actual: round(acts[k]?.q || 0), quantity_budget_to_date: round((past[k]?.q || 0) + (now[k]?.q || 0) * share) };
    }).filter((x) => x.revenue_budget_to_date_crore || x.revenue_actual_crore).sort((x, y) => x.variance_crore - y.variance_crore);
  }
  const perUnit = (rev, qty) => (qty ? round(rev / qty, 2) : null);
  return {
    period, months: months.map((x) => `${String(x).slice(0, 4)}-${String(x).slice(4)}`), scope: { channels: channels || "all", segments: segments || "all", categories: cats || "all" },
    sales_revenue: kpi(r, whole.r || 0, toDate.r, money),
    sales_quantity: kpi(q, whole.q || 0, toDate.q, round),
    total_quantity: kpi(q + fq, (whole.q || 0) + (whole.fq || 0), toDate.q + toDate.fq, round),
    free_quantity: { actual: round(fq), budget_whole_period: round(whole.fq || 0), variance_vs_whole_period: round(fq - (whole.fq || 0)), achievement_pct: pct(fq, whole.fq || 0),
      note: (whole.fq || 0) ? null : "The budget file has no free-quantity budget (it is zero), so free-quantity achievement cannot be worked out; the variance is simply the free quantity given." },
    revenue_per_unit: { actual: perUnit(r, q), budget: perUnit(whole.r || 0, whole.q || 0), variance: perUnit(r, q) != null && perUnit(whole.r || 0, whole.q || 0) != null ? round(perUnit(r, q) - perUnit(whole.r || 0, whole.q || 0), 2) : null },
    ...(breakdown ? { by, breakdown_furthest_behind_first: breakdown } : {}),
    label: "Budget from the database table BUDGET_WIP: national, domestic, by channel and product. It cannot be split by branch. The dashboard reads its budget from an Excel file Vaani cannot see yet, so its figures may differ slightly.",
  };
}

export function targetProgress(key, f, measure, period, asOf, category) {
  const d = open();
  if ((key.role === "scoped" && (key.reps || []).length) ) throw new Blocked("There are no targets per sales rep in the data yet.", "Ask about your sales against last year instead.");
  if ((key.role === "scoped" && (key.channels || []).length) || f.channel) throw new Blocked("Targets are kept by channel number, and nobody has yet told Vaani which number is which channel.", "Ask about your channel's sales against last year instead.");
  // Which sales offices (branch codes) the key and the request cover.
  const branchRows = d.prepare("SELECT code, name, region FROM branch").all();
  let offices = null;
  const s = scope(key, { branch: f.branch, region: f.region }, true); // also runs the key's blocks
  if (key.role === "branch") offices = branchRows.filter((b) => key.branches.map((x) => x.toLowerCase()).includes(String(b.name).toLowerCase())).map((b) => b.code);
  if (key.role === "scoped" && (key.regions || []).length) offices = branchRows.filter((b) => key.regions.includes(b.region)).map((b) => b.code);
  if (f.branch) offices = (offices || branchRows.map((b) => b.code)).filter((c) => branchRows.find((b) => b.code === c && b.name.toLowerCase() === f.branch.toLowerCase()));
  if (f.region) offices = (offices || branchRows.map((b) => b.code)).filter((c) => branchRows.find((b) => b.code === c && b.region === f.region));
  // Product categories: a named budget category, or the categories that belong to the key's segment.
  let cats = category ? [category.toUpperCase()] : null;
  if (key.role === "scoped" && (key.segments || []).length) {
    const segCats = d.prepare(`SELECT bcat FROM (SELECT bcat, segment, COUNT(*) n, ROW_NUMBER() OVER (PARTITION BY bcat ORDER BY COUNT(*) DESC) rk FROM product WHERE bcat IS NOT NULL AND bcat <> '' GROUP BY bcat, segment) WHERE rk = 1 AND segment IN (${key.segments.map(() => "?").join(",")})`).all(...key.segments).map((x) => x.bcat);
    cats = cats ? cats.filter((c) => segCats.includes(c)) : segCats;
  }
  // The period's months (financial year from April) and how much of the current month has gone.
  const [y, m, day] = asOf.split("-").map(Number);
  const fyStart = m >= 4 ? y : y - 1;
  const months = [];
  const addMonths = (fromY, fromM, count) => { for (let i = 0; i < count; i++) { const mm = ((fromM - 1 + i) % 12) + 1, yy = fromY + Math.floor((fromM - 1 + i) / 12); months.push(yy * 100 + mm); } };
  if (period === "MTD") addMonths(y, m, 1);
  else if (period === "QTD") addMonths(y, m - ((m - 1) % 3), ((m - 1) % 3) + 1);
  else if (period === "YTD") addMonths(fyStart, 4, ((m - 4 + 12) % 12) + 1);
  else addMonths(fyStart, 4, 12); // FY
  const cur = y * 100 + m, daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate(), share = day / daysIn;
  const tCol = measure === "revenue" ? "value" : "qty";
  const tWhere = (list) => `ym IN (${list.map(() => "?").join(",")})${offices ? ` AND office IN (${offices.map(() => "?").join(",") || "''"})` : ""}${cats ? ` AND bcat IN (${cats.map(() => "?").join(",") || "''"})` : ""}`;
  const tArgs = (list) => [...list, ...(offices || []), ...(cats || [])];
  const tSum = (list) => (list.length ? d.prepare(`SELECT SUM(${tCol}) AS v FROM target WHERE ${tWhere(list)}`).get(...tArgs(list)).v || 0 : 0);
  const past = months.filter((x) => x < cur), future = months.filter((x) => x > cur), hasCur = months.includes(cur);
  const curTarget = hasCur ? tSum([cur]) : 0;
  const fullTarget = tSum(months);
  const toDateTarget = tSum(past) + curTarget * share;
  // Achieved so far in the period: domestic sales under the golden rules, with the key's filter.
  const mCol = measure === "revenue" ? "r" : "q";
  const start = months[0] * 100 + 1, end = Number(asOf.replace(/-/g, ""));
  const catWhere = cats ? ` AND bcat IN (${cats.map(() => "?").join(",") || "''"})` : "";
  const actual = (from, to) => d.prepare(`SELECT SUM(${mCol}) AS v FROM v WHERE d >= ? AND d <= ? AND org = 'DOM'${s.where}${catWhere}`).get(from, to, ...s.args, ...(cats || [])).v || 0;
  const achieved = actual(start, end);
  const curAchieved = hasCur ? actual(cur * 100 + 1, end) : 0;
  const lastDay = (ym) => new Date(Date.UTC(Math.floor(ym / 100), ym % 100, 0)).getUTCDate();
  const periodEnd = months.at(-1); const daysLeft = Math.max(0, Math.round((Date.UTC(Math.floor(periodEnd / 100), (periodEnd % 100) - 1, lastDay(periodEnd)) - Date.UTC(y, m - 1, day)) / 86400000));
  const curDaysLeft = daysIn - day;
  const fmt = measure === "revenue" ? (v) => ({ rupees: round(v), crore: crore(v) }) : (v) => round(v);
  const pct = (a, b) => (b ? round((a / b) * 100, 1) : null);
  return {
    period, months: months.map((x) => `${String(x).slice(0, 4)}-${String(x).slice(4)}`), measure: measure === "revenue" ? "domestic revenue (rupees)" : "domestic pieces",
    scope: { offices: offices ? offices.length : "all", categories: cats || "all" },
    target_for_whole_period: fmt(fullTarget), target_up_to_today: fmt(toDateTarget), achieved: fmt(achieved),
    achievement_vs_target_to_date_pct: pct(achieved, toDateTarget), achievement_vs_whole_period_pct: pct(achieved, fullTarget),
    still_needed_for_period: fmt(Math.max(0, fullTarget - achieved)), days_left_in_period: daysLeft,
    needed_per_day: daysLeft ? fmt(Math.max(0, fullTarget - achieved) / daysLeft) : null,
    this_month: hasCur ? { target: fmt(curTarget), achieved: fmt(curAchieved), achievement_pct: pct(curAchieved, curTarget), days_left: curDaysLeft, needed_per_day: curDaysLeft ? fmt(Math.max(0, curTarget - curAchieved) / curDaysLeft) : null } : null,
    label: "Planning targets from the database table SalesTargetsFY27. They are about 1% different from the dashboard's targets (₹1,936 Cr against ₹1,914 Cr for April to November), because the dashboard reads an Excel file Vaani cannot see yet.",
  };
}

// ---------- one customer's history (copy only) ----------
/** One customer's sales month by month, across every code of that business the key can see: the months, the
 *  last order, the usual gap between orders, the branches and what they bought most. `customer` is a code or
 *  part of the name. Several different businesses matching the name come back as a list to choose from. */
export function customerHistory(key, customer, months, asOf) {
  const d = open(); const s = scope(key, {}, true);
  const q = String(customer || "").trim();
  if (!q) throw new Error("Say which customer: a name or a customer code.");
  const end = Number(asOf.replace(/-/g, ""));
  const start = (() => { let y = Math.floor(end / 10000), m = Math.floor(end / 100) % 100 - (months - 1); while (m <= 0) { m += 12; y--; } return y * 10000 + m * 100 + 1; })();
  const byCode = /^\d+$/.test(q);
  const found = d.prepare(`SELECT customer_code AS code, MAX(customer) AS name, MAX(branch) AS branch FROM v
    WHERE ${byCode ? "customer_code = ?" : "LOWER(customer) LIKE ?"} AND d >= ? AND org = 'DOM'${s.where} GROUP BY customer_code LIMIT 2000`)
    .all(byCode ? q : `%${q.toLowerCase().replace(/\s+/g, "%")}%`, start - 10000, ...s.args);
  if (!found.length) return { found: false, note: `No customer matching "${q}" among the customers your key covers, in the last ${months + 12} months.` };
  // The same business often has one code per branch or state: codes sharing the exact name are one customer.
  const names = [...new Set(found.map((x) => String(x.name || "").replace(/\s+/g, " ").trim().toLowerCase()))];
  if (names.length > 1 && !byCode) {
    const exact = names.find((n) => n === q.toLowerCase());
    if (!exact) return { found: false, choose_one: [...new Set(found.map((x) => x.name))].slice(0, 15), note: "Several customers match. Ask again with the full name or a customer code." };
  }
  const name = byCode ? found[0].name : found.find((x) => names.length === 1 || String(x.name).replace(/\s+/g, " ").trim().toLowerCase() === q.toLowerCase()).name;
  const codes = byCode ? [q] : found.filter((x) => String(x.name).replace(/\s+/g, " ").trim().toLowerCase() === String(name).replace(/\s+/g, " ").trim().toLowerCase()).map((x) => x.code);
  const inC = `customer_code IN (${codes.map(() => "?").join(",")})`;
  const rows = d.prepare(`SELECT d / 100 AS ym, SUM(r) AS r, SUM(q) AS q, COUNT(DISTINCT CASE WHEN r > 0 THEN d END) AS days FROM v WHERE ${inC} AND d >= ? AND d <= ? AND org = 'DOM'${s.where} GROUP BY d / 100`).all(...codes, start - 10000, end, ...s.args);
  const by = new Map(rows.map((x) => [x.ym, x]));
  const list = [];
  for (let y = Math.floor(start / 10000), m = Math.floor(start / 100) % 100; y * 100 + m <= Math.floor(end / 100); m === 12 ? (m = 1, y++) : m++) {
    const ym = y * 100 + m, x = by.get(ym), ly = by.get(ym - 100);
    list.push({ month: `${y}-${String(m).padStart(2, "0")}`, revenue: money(x?.r || 0), pieces: round(x?.q || 0), order_days: x?.days || 0, revenue_same_month_last_year: money(ly?.r || 0) });
  }
  // An order day is a day with sales; a day with only returns or credit notes is not an order.
  const days = d.prepare(`SELECT d FROM v WHERE ${inC} AND d >= ? AND d <= ? AND org = 'DOM'${s.where} GROUP BY d HAVING SUM(r) > 0 ORDER BY d`).all(...codes, start - 10000, end, ...s.args).map((x) => x.d);
  const asDate = (n) => new Date(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100));
  const gaps = days.slice(1).map((x, i) => Math.round((asDate(x) - asDate(days[i])) / 86400000)).sort((a, b) => a - b);
  const last = days.at(-1);
  const products = d.prepare(`SELECT MAX(product) AS product, MAX(category) AS category, SUM(r) AS r FROM v WHERE ${inC} AND d >= ? AND d <= ? AND org = 'DOM'${s.where} GROUP BY product_code ORDER BY r DESC LIMIT 5`).all(...codes, start, end, ...s.args);
  const branches = d.prepare(`SELECT branch, SUM(r) AS r FROM v WHERE ${inC} AND d >= ? AND d <= ? AND org = 'DOM'${s.where} GROUP BY branch ORDER BY r DESC`).all(...codes, start, end, ...s.args);
  return {
    found: true, customer: name, codes: codes.length, months: list,
    last_order: last ? `${String(last).slice(0, 4)}-${String(last).slice(4, 6)}-${String(last).slice(6)}` : null,
    days_since_last_order: last ? Math.round((asDate(end) - asDate(last)) / 86400000) : null,
    usual_days_between_orders: gaps.length ? gaps[gaps.length >> 1] : null,
    branches: branches.map((b) => ({ branch: b.branch, revenue: money(b.r) })),
    top_products: products.map((p) => ({ product: p.product, category: p.category, revenue: money(p.r) })),
  };
}
