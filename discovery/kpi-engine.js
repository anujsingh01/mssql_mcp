// Works out a company's KPIs from its morning copy, from the KPI list in its pack (kpis.json). A KPI is a small
// recipe: an operation (value, ratio, growth, variance, achievement) over measures in time windows. Each window is
// summed once and reused, so even 53 KPIs over millions of invoice lines answer in about a second.
import fs from "node:fs";
import pack from "../src/company.cjs";

process.removeAllListeners("warning");
const { DatabaseSync } = await import("node:sqlite");

const PERIOD_WORDS = { YTD: "this year so far", PY: "the same dates last year", PY_FULL: "the whole of last year", CY_FULL: "the whole of this year",
  PREV_DAY: "the previous day", PREV_MONTH: "last month", YTD_MONTHS: "this year's months so far" };

export function loadKpis() {
  return fs.existsSync(pack.file("kpis.json")) ? pack.json("kpis.json").kpis : [];
}

export function createKpiEngine(file = process.env.VAANI_LOCAL_DB || pack.data("local.sqlite")) {
  const db = new DatabaseSync(file, { readOnly: true });
  const meta = Object.fromEntries(db.prepare("SELECT k, v FROM meta").all().map((r) => [r.k, r.v]));
  const asOf = meta.data_as_of;
  const hasQn = db.prepare("PRAGMA table_info(fact)").all().some((c) => c.name === "qn") && (db.prepare("SELECT COUNT(qn) c FROM fact WHERE d >= 20250401 LIMIT 1").get().c > 0);
  const num = (iso) => Number(iso.replace(/-/g, ""));
  const shiftYear = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate(); return `${y + n}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`; };
  const [y, m] = asOf.split("-").map(Number), fy = m >= 4 ? y : y - 1;
  const day = (offset) => { const t = new Date(asOf + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + offset); return t.toISOString().slice(0, 10); };
  const pm = m === 1 ? [y - 1, 12] : [y, m - 1];
  const WINDOWS = {
    YTD: [`${fy}-04-01`, asOf], PY: [`${fy - 1}-04-01`, shiftYear(asOf, -1)], PY_FULL: [`${fy - 1}-04-01`, `${fy}-03-31`], CY_FULL: [`${fy}-04-01`, `${fy + 1}-03-31`],
    PREV_DAY: [day(-1), day(-1)], PREV_MONTH: [`${pm[0]}-${String(pm[1]).padStart(2, "0")}-01`, new Date(Date.UTC(pm[0], pm[1], 0)).toISOString().slice(0, 10)],
  };
  const ytdMonths = []; for (let i = 0; i < ((m - 4 + 12) % 12) + 1; i++) { const mm = ((3 + i) % 12) + 1; ytdMonths.push((fy + (mm < 4 ? 1 : 0)) * 100 + mm); }
  const cache = {};
  function sums(p) {
    if (cache[p]) return cache[p];
    if (p === "YTD_MONTHS") {
      const ph = ytdMonths.map(() => "?").join(",");
      const t = db.prepare(`SELECT SUM(qty) tq, SUM(value) tr FROM target WHERE ym IN (${ph})`).get(...ytdMonths);
      const b = db.prepare(`SELECT SUM(qty) bq, SUM(free) bfq, SUM(value) br FROM budget WHERE ym IN (${ph})`).get(...ytdMonths);
      return (cache[p] = { tq: t.tq, tr: t.tr, bq: b.bq, bfq: b.bfq, br: b.br, btotal: (b.bq || 0) + (b.bfq || 0) });
    }
    const [from, to] = WINDOWS[p];
    const x = db.prepare(`SELECT SUM(q) q, ${hasQn ? "SUM(qn)" : "NULL"} qn, SUM(fq) fq, SUM(r) r, SUM(CASE WHEN o = 'DOM' THEN q ELSE 0 END) rq,
      SUM(CASE WHEN o = 'DOM' THEN fq ELSE 0 END) dfq FROM fact WHERE d >= ? AND d <= ?`).get(num(from), num(to));
    return (cache[p] = { ...x, total: (x.q || 0) + (x.fq || 0), dtotal: (x.rq || 0) + (x.dfq || 0) });
  }
  function evalCalc(c) {
    if (!c) return null;
    if (c.m) { const v = sums(c.p)[c.m]; return v == null ? null : Number(v); }
    const a = evalCalc(c.a), b = c.b ? evalCalc(c.b) : null;
    if (a == null || (c.b && b == null)) return null;
    if (c.op === "value") return a;
    if (c.op === "ratio") return b ? a / b : null;
    if (c.op === "variance") return a - b;
    if (c.op === "growth") return b ? (a / b - 1) * 100 : null;
    if (c.op === "achievement") return b ? (a / b) * 100 : null;
    return null;
  }
  const indian = (n) => Math.round(n).toLocaleString("en-IN");
  function display(v, unit) {
    if (v == null) return null;
    const sign = v < 0 ? "minus " : "", a = Math.abs(v);
    if (unit === "rupees") return `${sign}₹${(a / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 2 })} crore`;
    if (unit === "rupees per piece") return `${sign}₹${a.toLocaleString("en-IN", { maximumFractionDigits: 1 })} per piece`;
    if (unit === "percent") return `${v.toFixed(1)}%`;
    if (unit === "thousand pieces") return `${sign}${indian(a / 1000)} thousand pieces`;
    return a >= 1e7 ? `${sign}${(a / 1e7).toFixed(2)} crore pieces (${indian(a)})` : a >= 1e5 ? `${sign}${(a / 1e5).toFixed(2)} lakh pieces (${indian(a)})` : `${sign}${indian(a)} pieces`;
  }
  const usesQn = (c) => !!c && (c.m === "qn" || usesQn(c.a) || usesQn(c.b));
  /** One KPI's number, ready to say. */
  function compute(kpi) {
    const t0 = Date.now(), value = evalCalc(kpi.calc);
    const windows = new Set(); (function walk(c) { if (!c) return; if (c.p) windows.add(c.p); walk(c.a); walk(c.b); })(kpi.calc);
    return { id: kpi.id, value, unit: kpi.unit, display: display(value, kpi.unit), as_of: asOf, windows: [...windows].map((p) => ({ p, words: PERIOD_WORDS[p], range: WINDOWS[p] || ytdMonths })),
      missing: kpi.calc && value == null ? (usesQn(kpi.calc) && !hasQn ? "quantity without conversion is not in the copy yet" : "the figure it is compared with is zero, so it cannot be worked out") : null, ms: Date.now() - t0 };
  }
  return { asOf, compute, windows: WINDOWS, close: () => db.close() };
}
