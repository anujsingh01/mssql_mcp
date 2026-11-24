// Certified questions: fixed, checked formulas that any key may ask. The key decides which rows they see.
import { z } from "zod";
import { audited } from "./audit.js";
import { resolveBranches } from "./keys.js";
import {
  fromFor, cachedQuery, KEPT, LINE, DIMS, BRANCH_UNIVERSE, IN_WINDOWS, IS_CY,
  windows, scopeFilter, keyNeedsCustomer, receipt, round, growth, crore, dataAsOf,
} from "./golden.js";

const period = z.enum(["MTD", "QTD", "YTD"]).default("YTD")
  .describe("MTD = this month so far, QTD = this quarter so far, YTD = this financial year so far (from 1 April). Always compared with the same dates last year.");
const measure = z.enum(["quantity", "revenue"]).default("quantity")
  .describe("quantity = pieces sold (all sales organisations); revenue = domestic revenue in rupees");
const asOf = z.string().optional().describe("Optional end date like 2026-11-08. Defaults to the latest data.");
const filters = {
  branch: z.string().optional().describe("Branch name, e.g. Chennai"),
  region: z.string().optional().describe("South, East, North or West"),
  channel: z.string().optional().describe("Customer channel, e.g. E-Commerce"),
};
const money = (v) => ({ rupees: round(v), crore: crore(v) });

export function registerCertified(server, key) {
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (args) => {
    await resolveBranches(key);
    return fn(args);
  }));

  tool("sales_summary", {
    title: "Sales summary",
    description: "Pieces sold and domestic revenue for this month, quarter or year so far, against the same dates last year. Filtered to the caller's key.",
    inputSchema: { period, as_of: asOf, ...filters },
  }, async ({ period, as_of, ...f }) => {
    const w = await windows(period, as_of);
    const params = { ...w.params };
    const scope = scopeFilter(key, f, params);
    const r = await cachedQuery(`
      SELECT SUM(CASE WHEN ${IS_CY} THEN ${LINE.quantity} ELSE 0 END) AS q_cy,
             SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE.quantity} END) AS q_py,
             SUM(CASE WHEN ${IS_CY} THEN ${LINE.revenue} ELSE 0 END) AS r_cy,
             SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE.revenue} END) AS r_py
      ${fromFor(!!f.channel || keyNeedsCustomer(key))} WHERE ${IN_WINDOWS} AND ${KEPT}${scope}`, { params });
    const x = r.rows[0];
    return {
      answer: {
        pieces: { this_period: round(x.q_cy), same_dates_last_year: round(x.q_py), growth_pct: growth(x.q_cy, x.q_py) },
        domestic_revenue: { this_period: money(x.r_cy), same_dates_last_year: money(x.r_py), growth_pct: growth(x.r_cy, x.r_py) },
        filters_applied: f,
      },
      receipt: receipt(key, "sales_summary", w),
    };
  });

  tool("why_did_it_move", {
    title: "Why did it move?",
    description: "Splits the change against the same dates last year into its biggest causes, by channel, category, segment, region, branch, product or customer.",
    inputSchema: {
      period, measure, as_of: asOf, ...filters,
      by: z.enum(Object.keys(DIMS)).default("channel").describe("What to split the change by"),
      top: z.number().int().min(3).max(25).default(8),
    },
  }, async ({ period, measure, as_of, by, top, ...f }) => {
    const w = await windows(period, as_of);
    const params = { ...w.params };
    const scope = scopeFilter(key, f, params);
    const dim = DIMS[by];
    const name = by === "customer" ? "MAX(c.BillToPartyName)" : `MAX(${dim})`;
    const dom = measure === "revenue" ? " AND s.SalesOrg = 'DOM'" : "";
    const r = await cachedQuery(`
      SELECT TOP (${top + 1}) GROUPING(${dim}) AS is_total, ${name} AS name,
             SUM(CASE WHEN ${IS_CY} THEN ${LINE[measure]} ELSE 0 END) AS cy,
             SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE[measure]} END) AS py
      ${fromFor(by === "channel" || by === "customer" || !!f.channel || keyNeedsCustomer(key))} WHERE ${IN_WINDOWS} AND ${KEPT}${dom}${scope}
      GROUP BY GROUPING SETS ((${dim}), ())
      ORDER BY GROUPING(${dim}) DESC,
               ABS(SUM(CASE WHEN ${IS_CY} THEN ${LINE[measure]} ELSE 0 END) - SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE[measure]} END)) DESC`,
      { params });
    const total = r.rows.find((x) => x.is_total === 1) || { cy: 0, py: 0 };
    const items = r.rows.filter((x) => x.is_total !== 1).map((x) => ({
      [by]: x.name ?? "(not set)", this_period: round(x.cy), last_year: round(x.py), change: round(x.cy - x.py), growth_pct: growth(x.cy, x.py),
    }));
    const listed = items.reduce((t, x) => t + x.change, 0);
    const change = round(total.cy - total.py);
    return {
      answer: {
        measure: measure === "revenue" ? "domestic revenue (rupees)" : "pieces",
        total: { this_period: round(total.cy), last_year: round(total.py), change, growth_pct: growth(total.cy, total.py) },
        biggest_causes: items,
        everything_else: round(change - listed),
      },
      receipt: receipt(key, "why_did_it_move", w, { split_by: by }),
    };
  });

  tool("branch_rank", {
    title: "Branch rank",
    description: "Ranks branches by growth against the same dates last year. A branch key sees only its own position, never another branch's numbers.",
    inputSchema: { period, measure, as_of: asOf },
  }, async ({ period, measure, as_of }) => {
    const w = await windows(period, as_of);
    const dom = measure === "revenue" ? " AND s.SalesOrg = 'DOM'" : "";
    const rparams = { ...w.params };
    const slice = key.role === "scoped" ? scopeFilter(key, {}, rparams) : ""; // a scoped key ranks branches on its own slice only
    // The server looks at every branch to work out the rank; only the caller's own row leaves this function.
    const r = await cachedQuery(`
      SELECT b.[Branch Name] AS branch, MAX(b.Region) AS region,
             SUM(CASE WHEN ${IS_CY} THEN ${LINE[measure]} ELSE 0 END) AS cy,
             SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE[measure]} END) AS py
      ${fromFor(keyNeedsCustomer(key))} WHERE ${IN_WINDOWS} AND ${KEPT}${dom} AND ${BRANCH_UNIVERSE}${slice}
      GROUP BY b.[Branch Name]`, { params: rparams });
    const ranked = r.rows.filter((x) => Number(x.py) > 0)
      .map((x) => ({ branch: x.branch, region: x.region, this_period: round(x.cy), last_year: round(x.py), growth_pct: growth(x.cy, x.py) }))
      .sort((a, b) => b.growth_pct - a.growth_pct)
      .map((x, i) => ({ rank: i + 1, ...x }));
    const of = ranked.length;
    const band = (rank) => (rank <= Math.ceil(of / 4) ? "top quarter" : rank > of - Math.ceil(of / 4) ? "bottom quarter" : "middle half");
    const rcpt = receipt(key, "branch_rank", w, { ranked_by: `growth in ${measure}`, branches_compared: of });
    if (key.role !== "branch") return { answer: { ranking: ranked }, receipt: rcpt };
    const mine = ranked.filter((x) => key.branches.map((b) => b.toLowerCase()).includes(String(x.branch).toLowerCase()));
    return {
      answer: mine.map((x) => ({
        branch: x.branch, your_rank: x.rank, out_of: of, band: band(x.rank),
        your_growth_pct: x.growth_pct, your_this_period: x.this_period, your_last_year: x.last_year,
      })),
      receipt: { ...rcpt, your_key_hid: "Every other branch's name, figures and growth. Only your position is shown." },
    };
  });

  tool("top_list", {
    title: "Top products or customers",
    description: "Top products or customers for this month, quarter or year so far, with last year's figure for the same dates. Customers are grouped by customer code, so spelling variants do not split them.",
    inputSchema: {
      period, measure, as_of: asOf, ...filters,
      kind: z.enum(["products", "customers"]).default("products"),
      n: z.number().int().min(1).max(50).default(10),
    },
  }, async ({ period, measure, as_of, kind, n, ...f }) => {
    const w = await windows(period, as_of);
    const params = { ...w.params };
    const scope = scopeFilter(key, f, params);
    const dim = kind === "customers" ? "s.CustomerCode" : "p.Product_Description_With_Code";
    const name = kind === "customers" ? "MAX(c.BillToPartyName)" : `MAX(${dim})`;
    const dom = measure === "revenue" ? " AND s.SalesOrg = 'DOM'" : "";
    const r = await cachedQuery(`
      SELECT TOP (${n}) ${dim} AS code, ${name} AS name,
             SUM(CASE WHEN ${IS_CY} THEN ${LINE[measure]} ELSE 0 END) AS cy,
             SUM(CASE WHEN ${IS_CY} THEN 0 ELSE ${LINE[measure]} END) AS py
      ${fromFor(kind === "customers" || !!f.channel || keyNeedsCustomer(key))} WHERE ${IN_WINDOWS} AND ${KEPT}${dom}${scope}
      GROUP BY ${dim} ORDER BY cy DESC`, { params });
    return {
      answer: r.rows.map((x, i) => ({
        rank: i + 1, name: x.name, ...(kind === "customers" ? { customer_code: x.code } : {}),
        this_period: round(x.cy), last_year: round(x.py), growth_pct: growth(x.cy, x.py),
      })),
      receipt: receipt(key, "top_list", w, { measure, kind }),
    };
  });

  tool("lost_customers", {
    title: "Customers who went quiet",
    description: "Domestic customers who bought regularly in the 12 months before the quiet period but nothing since. Sorted by how much they used to buy.",
    inputSchema: {
      quiet_days: z.number().int().min(30).max(180).default(60).describe("How many days without a purchase"),
      min_active_months: z.number().int().min(3).max(12).default(9).describe("How many of the previous 12 months they bought in"),
      n: z.number().int().min(1).max(100).default(25),
      branch: filters.branch, region: filters.region, channel: filters.channel,
    },
  }, async ({ quiet_days, min_active_months, n, ...f }) => {
    const latest = await dataAsOf();
    const end = new Date(latest + "T00:00:00Z"); end.setUTCDate(end.getUTCDate() + 1);
    const qs = new Date(end); qs.setUTCDate(qs.getUTCDate() - quiet_days);
    const lb = new Date(qs); lb.setUTCFullYear(lb.getUTCFullYear() - 1);
    const d8 = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
    const params = { qs: d8(qs), lb: d8(lb), en: d8(end), minm: min_active_months };
    const scope = scopeFilter(key, f, params);
    const month = "CASE WHEN s.BillingDate < @qs THEN CONVERT(char(6), s.BillingDate, 112) END";
    const r = await cachedQuery(`
      SELECT TOP (${n}) s.CustomerCode AS code, MAX(c.BillToPartyName) AS name, MAX(b.[Branch Name]) AS branch,
             MAX(${CHANNEL_SQL}) AS channel,
             COUNT(DISTINCT ${month}) AS active_months,
             SUM(CASE WHEN s.BillingDate < @qs THEN ${LINE.revenue} ELSE 0 END) / 12 AS avg_monthly,
             CONVERT(varchar(10), MAX(s.BillingDate), 120) AS last_purchase
      ${fromFor(true)} WHERE s.BillingDate >= @lb AND s.BillingDate < @en AND s.SalesOrg = 'DOM' AND s.SaleQuantity > 0 AND ${KEPT}${scope}
      GROUP BY s.CustomerCode
      HAVING COUNT(DISTINCT ${month}) >= @minm AND MAX(s.BillingDate) < @qs
      ORDER BY avg_monthly DESC`, { params });
    const iso = (d) => d.toISOString().slice(0, 10);
    return {
      answer: r.rows.map((x) => ({
        customer: x.name, customer_code: x.code, branch: x.branch, channel: x.channel,
        months_bought_last_year: x.active_months, usual_monthly_revenue: money(x.avg_monthly), last_purchase: x.last_purchase,
      })),
      receipt: receipt(key, "lost_customers", { data_as_of: latest }, {
        rule: `Bought in at least ${min_active_months} of the 12 months from ${iso(lb)}, and nothing from ${iso(qs)} to ${latest}`,
        compared_with: "Each customer's own buying pattern",
      }),
    };
  });
}
const CHANNEL_SQL = `COALESCE(NULLIF(c.Channel,''), CASE WHEN s.SalesOrg = 'EXP' THEN 'Exports' END)`;
