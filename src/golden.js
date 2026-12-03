// The one place where the golden sales rules live. Every certified tool uses these fragments,
// so every key gets the same formula; only the row filter differs.
import { runReadOnly } from "./db.js";
import { Blocked } from "./audit.js";

export const RULES_VERSION = "golden-sales v1 (verified 2026-11-23: 377 of 417 dashboard numbers exact, rest explained)";
export const RULES = [
  "Moves between the company's own buildings (ZGST), ZCR3 credit notes and free-of-charge invoices (ZFOC) are removed",
  "Free goods, samples and some note types count as zero pieces",
  "Sets count by pieces (equivalent quantity factor)",
  "Revenue is domestic sales only, at the price before discount plus quantity discount; samples count as zero",
  "This period is always compared with the same dates last year",
];

const TYPES_OUT = "('ZGST','ZCR3','ZFOC')";
export const KEPT = `ISNULL(s.InvoiceType,'') NOT IN ${TYPES_OUT} AND ISNULL(s.RefDocType,'') NOT IN ${TYPES_OUT}`;
const QTY0 = `s.ItemCategory IN ('TANN','RENN') OR s.InvoiceType IN ('ZCR1','ZDR1','ZRK','ZDR3','ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY','ZCR1','ZDR1','ZRK','ZDR3')`;
const REV0 = `s.InvoiceType IN ('ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY')`;
const EQF = `ISNULL(TRY_CAST(p.Equivalent_Qty_Factor AS decimal(18,4)), 1)`;
export const LINE = {
  quantity: `(CASE WHEN ${QTY0} THEN 0 ELSE CAST(s.SaleQuantity AS decimal(18,2)) END * ${EQF})`,
  // Sales quantity without conversion (Power BI "Sales QTY w/o conversion"): the same lines, sets counted as one.
  quantityRaw: `(CASE WHEN ${QTY0} THEN 0 ELSE CAST(s.SaleQuantity AS decimal(18,2)) END)`,
  // Free quantity (Power BI "Free Quantity"): free items, samples, benefits and buy-backs, in equivalent pieces.
  free: `(CASE WHEN s.ItemCategory IN ('TANN','RENN') OR ${REV0} THEN CAST(s.SaleQuantity AS decimal(18,2)) ELSE 0 END * ${EQF})`,
  revenue: `(CASE WHEN ${REV0} THEN 0 WHEN s.SalesOrg = 'DOM' THEN CAST(s.BasicPrice AS decimal(18,2)) + CAST(s.QTY_DISCOUNT AS decimal(18,2)) ELSE 0 END)`,
};
const CUSTOMER_JOIN = `\n  LEFT JOIN dbo.PB_Customer_Master c ON CAST(c.BillToParty AS varchar(20)) = s.CustomerCode`;
/** The fact table with its lookups. The customer join is the slowest, so it is added only when needed. */
export const fromFor = (needCustomer) => `FROM dbo.Sales_Transactions_Detail s
  LEFT JOIN dbo.PB_Product_Master p ON p.Product_Code = s.ProductCode
  LEFT JOIN dbo.[Branch (MIS)] b ON b.[Branch Code] = s.BranchCode${needCustomer ? CUSTOMER_JOIN : ""}`;
export const FROM = fromFor(true);

// Answers are kept for 15 minutes: the data loads once a day. The key's filter is inside the SQL and
// parameters, so two keys never share a cached answer.
const cache = new Map();
export async function cachedQuery(sqlText, opts = {}) {
  const k = JSON.stringify([sqlText, opts.params || {}, opts.maxRows || 0]);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < 15 * 60 * 1000) return hit.value;
  const value = await runReadOnly(sqlText, opts);
  cache.set(k, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}
export const CHANNEL = `COALESCE(NULLIF(c.Channel,''), CASE WHEN s.SalesOrg = 'EXP' THEN 'Exports' END)`;
const NOT_EXPORT_OFFICES = "ISNULL(b.[Branch Name], '') NOT IN ('SO US','SO Non-US')";
export const BRANCH_UNIVERSE = `b.Region IN ('South','East','North','West') AND b.[Branch Name] NOT IN ('SO US','SO Non-US')`;
export const DIMS = {
  channel: CHANNEL,
  category: "p.Product_Category",
  segment: "p.Business_Segment",
  region: "CASE WHEN b.[Branch Name] IN ('SO US','SO Non-US') THEN 'Export offices' ELSE b.Region END", // the dashboard keeps the two export offices out of the regions
  branch: "b.[Branch Name]",
  product: "p.Product_Description_With_Code",
  customer: "s.CustomerCode",
};

// ---------- dates ----------

const ymd = (d) => d.toISOString().slice(0, 10);
const sqlDate = (d) => ymd(d).replace(/-/g, ""); // YYYYMMDD is safe whatever the server's date language
const lastYear = (d) => { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() - 1); return x; };

let asOfCache = null;
/** The latest billing date in the data (never in the future). Cached for 15 minutes. */
export async function dataAsOf() {
  if (asOfCache && Date.now() - asOfCache.at < 15 * 60 * 1000) return asOfCache.value;
  const r = await runReadOnly(
    "SELECT CONVERT(varchar(10), MAX(BillingDate), 120) AS d FROM dbo.Sales_Transactions_Detail WHERE BillingDate <= GETDATE()"
  );
  asOfCache = { at: Date.now(), value: r.rows[0].d };
  return asOfCache.value;
}

/** Like-for-like windows: a day, the last 7 days, or month, quarter or year so far. FY starts 1 April. End dates are exclusive. */
export async function windows(period, asOfArg, fromArg) {
  // A range that is too long or back to front is refused before the database is asked.
  if (fromArg) windowsFrom(period, asOfArg || new Date().toISOString().slice(0, 10), "9999-12-31", fromArg);
  return windowsFrom(period, asOfArg, await dataAsOf(), fromArg);
}
/** The same windows, worked out from a known latest date (used by the local copy, with no database call). */
export function windowsFrom(period, asOfArg, latest, fromArg) {
  const asOf = asOfArg || latest;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("as_of must look like 2026-11-08");
  if (asOf > latest) throw new Error(`as_of ${asOf} is after the latest data (${latest}).`);
  const d = new Date(asOf + "T00:00:00Z");
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  // DAY is the one day (as_of, else the latest day loaded); WEEK the 7 days ending on it.
  // An exact range (from a start date to as_of) when a start date is given: at most a year, so this year's dates and
  // last year's same dates never overlap.
  if (fromArg) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromArg)) throw new Error("from must look like 2026-10-01");
    if (fromArg > asOf) throw new Error(`from ${fromArg} is after the end date ${asOf}.`);
    if ((d - new Date(fromArg + "T00:00:00Z")) / 86400000 > 365) throw new Error("A date range can be at most a year long.");
    period = "RANGE";
  }
  const start = fromArg ? new Date(fromArg + "T00:00:00Z")
    : period === "DAY" ? d
    : period === "WEEK" ? new Date(d.getTime() - 6 * 86400000)
    : period === "MTD" ? new Date(Date.UTC(y, m, 1))
    : period === "QTD" ? new Date(Date.UTC(y, m - (m % 3), 1))
    : new Date(Date.UTC(m >= 3 ? y : y - 1, 3, 1));
  const end = new Date(d.getTime() + 86400000);
  const cy = { from: start, to: end }, py = { from: lastYear(start), to: lastYear(end) };
  const label = (w) => `${ymd(w.from)} to ${ymd(new Date(w.to.getTime() - 86400000))}`;
  return {
    period, data_as_of: latest,
    this_period: label(cy), compared_with: label(py),
    params: { cf: sqlDate(cy.from), ct: sqlDate(cy.to), pf: sqlDate(py.from), pt: sqlDate(py.to) },
  };
}
export const IN_WINDOWS = `((s.BillingDate >= @cf AND s.BillingDate < @ct) OR (s.BillingDate >= @pf AND s.BillingDate < @pt))`;
export const IS_CY = `s.BillingDate >= @cf`;

// ---------- the key's row filter (applied on the server, before anything is returned) ----------

/**
 * Returns extra WHERE conditions for this key plus any optional filters the caller asked for.
 * A branch key asking for anything outside its branches is refused with Blocked.
 */
export function scopeFilter(key, filters = {}, params) {
  const parts = [];
  const { branch, region, channel } = filters;
  if (key.role === "branch") {
    const mine = key.branches.map((b) => b.toLowerCase());
    if (branch && !mine.includes(branch.toLowerCase())) {
      throw new Blocked(`Your key covers ${key.branches.join(", ")} only. ${branch} is outside it.`,
        "Ask branch_rank to see where your branch stands among all branches, without seeing their numbers.");
    }
    if (region) {
      throw new Blocked(`Your key covers ${key.branches.join(", ")} only, not a whole region.`,
        "Ask branch_rank to compare your branch with the others without seeing their numbers.");
    }
    parts.push(`s.BranchCode IN (${key.branchCodes.map((c, i) => { params[`kb${i}`] = c; return `@kb${i}`; }).join(",")})`);
  } else {
    if (key.role === "scoped") {
      const list = (field, col, label) => {
        const vals = key[field] || [];
        if (!vals.length) return;
        parts.push(`${col} IN (${vals.map((v, i) => { params[`k${field}${i}`] = v; return `@k${field}${i}`; }).join(",")})`);
        const asked = { regions: region, channels: channel }[field];
        if (asked && !vals.map((v) => v.toLowerCase()).includes(asked.toLowerCase())) {
          throw new Blocked(`Your key covers ${label} ${vals.join(", ")} only. ${asked} is outside it.`,
            "Ask about your own area, or ask branch_rank to compare branches within it.");
        }
      };
      list("regions", "b.Region", "the region");
      if ((key.regions || []).length) parts.push(NOT_EXPORT_OFFICES);
      list("channels", CHANNEL, "the channels");
      list("segments", "p.Business_Segment", "the product segment");
      list("reps", "s.TsoId", "rep code");
    }
    if (branch) { params.f_branch = branch; parts.push("b.[Branch Name] = @f_branch"); }
    if (region) { params.f_region = region; parts.push("b.Region = @f_region", NOT_EXPORT_OFFICES); }
  }
  if (channel) { params.f_channel = channel; parts.push(`${CHANNEL} = @f_channel`); }
  return parts.length ? " AND " + parts.join(" AND ") : "";
}

export function hiddenBy(key) {
  if (key.role === "owner") return "Nothing. Owner key.";
  if (key.role === "department") return "No sales rows. Free SQL, the watchdog and the audit log are owner-only.";
  if (key.role === "scoped") {
    const parts = [["regions", "regions"], ["channels", "channels"], ["segments", "product segments"], ["reps", "sales booked under rep codes"]]
      .filter(([f]) => (key[f] || []).length).map(([f, l]) => `${l} other than ${key[f].join(", ")}`);
    return `All ${parts.join("; ")}`;
  }
  return `Every branch except ${key.branches.join(", ")}`;
}

/** True when this key's own filter needs the (slow) customer join. */
export const keyNeedsCustomer = (key) => key.role === "scoped" && (key.channels || []).length > 0;

export function receipt(key, tool, w, extra = {}) {
  return {
    tool, key: key.label, rules_version: RULES_VERSION, rules: RULES,
    data_as_of: w?.data_as_of, this_period: w?.this_period, compared_with: w?.compared_with,
    your_key_hid: hiddenBy(key), ...extra,
  };
}

export const round = (v, dp = 0) => (v == null ? null : Number(Number(v).toFixed(dp)));
export const growth = (cy, py) => (py ? round(((cy - py) / Math.abs(py)) * 100, 1) : null);
export const crore = (v) => round(Number(v) / 1e7, 2);
