// Supply chain questions: stock on hand (daily SAP snapshot), stock cover against recent sales, and
// moves between the company's own buildings (ZGST). No customer names or prices of sales.
import { z } from "zod";
import { audited } from "./audit.js";
import { cachedQuery, windows, round, growth, crore, RULES_VERSION } from "./golden.js";

const STOCK = "dbo.SAP_Stock_Data_Upto2Months";
const FG = "('TRAD','FINH')"; // finished goods: traded and made in-house
const ymd = (d) => d.toISOString().slice(0, 10);

/** Latest snapshot date and the one about 7 days earlier, as stored ("dd/mm/yyyy"). */
async function snapshots() {
  const r = await cachedQuery(`SELECT TOP 20 UPLOADED_DATE AS d, TRY_CONVERT(date, UPLOADED_DATE, 103) AS dt
    FROM ${STOCK} GROUP BY UPLOADED_DATE ORDER BY TRY_CONVERT(date, UPLOADED_DATE, 103) DESC`);
  const latest = r.rows[0];
  const target = new Date(latest.dt); target.setUTCDate(target.getUTCDate() - 7);
  const prev = r.rows.find((x) => new Date(x.dt) <= target) || r.rows[r.rows.length - 1];
  return { latest: latest.d, latestIso: ymd(new Date(latest.dt)), prev: prev.d, prevIso: ymd(new Date(prev.dt)) };
}
const receipt = (key, tool, extra) => ({
  tool, key: key.label, rules_version: "stock v1 (SAP daily snapshot; checked 2026-11-24: fresh daily, 54 plants, no duplicate rows; values not yet reconciled with finance)",
  your_key_hid: "Customer names and sales prices", ...extra,
});

export function registerSupply(server, key) {
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, fn));

  tool("stock_summary", {
    title: "Stock on hand",
    description: "Stock on hand from today's SAP snapshot, by plant, material type or material group, with the change against about a week ago. Values in rupees, quantities in pieces.",
    inputSchema: {
      by: z.enum(["plant", "material_type", "material_group"]).default("plant"),
      plant: z.string().optional().describe("Plant code, e.g. KND1"),
      finished_goods_only: z.boolean().default(true).describe("Only sellable finished goods (traded and made in-house)"),
      top: z.number().int().min(3).max(30).default(12),
    },
  }, async ({ by, plant, finished_goods_only, top }) => {
    const s = await snapshots();
    const dim = { plant: "Plant", material_type: "MaterialType", material_group: "MaterialGroup" }[by];
    const params = { l: s.latest, p: s.prev };
    let where = `UPLOADED_DATE IN (@l, @p)`;
    if (finished_goods_only) where += ` AND MaterialType IN ${FG}`;
    if (plant) { params.plant = plant; where += " AND Plant = @plant"; }
    const r = await cachedQuery(`SELECT TOP (${top + 1}) GROUPING(${dim}) AS is_total, ${dim} AS item,
        SUM(CASE WHEN UPLOADED_DATE = @l THEN StockValue ELSE 0 END) AS v_now, SUM(CASE WHEN UPLOADED_DATE = @p THEN StockValue ELSE 0 END) AS v_prev,
        SUM(CASE WHEN UPLOADED_DATE = @l THEN StockOnHand ELSE 0 END) AS q_now, SUM(CASE WHEN UPLOADED_DATE = @p THEN StockOnHand ELSE 0 END) AS q_prev
      FROM ${STOCK} WHERE ${where} GROUP BY GROUPING SETS ((${dim}), ()) ORDER BY GROUPING(${dim}) DESC, v_now DESC`, { params });
    const row = (x) => ({ value_now_crore: crore(x.v_now), value_week_ago_crore: crore(x.v_prev), value_change_pct: growth(x.v_now, x.v_prev), pieces_now: round(x.q_now), pieces_week_ago: round(x.q_prev) });
    const total = r.rows.find((x) => x.is_total === 1);
    return {
      answer: { total: total ? row(total) : null, [`by_${by}`]: r.rows.filter((x) => x.is_total !== 1).map((x) => ({ [by]: x.item || "(blank)", ...row(x) })) },
      receipt: receipt(key, "stock_summary", { data_as_of: s.latestIso, compared_with: `snapshot of ${s.prevIso}`, scope: finished_goods_only ? "finished goods only" : "all material types" }),
    };
  });

  tool("stock_cover", {
    title: "Stock cover",
    description: "Days of stock for finished goods: stock on hand today divided by average daily sales of the last 90 days. Flags products about to run out (low) or sitting too long (high). Nationally, or for one plant.",
    inputSchema: {
      flag: z.enum(["low", "high", "all"]).default("low").describe("low = under 15 days of cover; high = over 180 days or no sales"),
      plant: z.string().optional().describe("Plant code, e.g. KND1. Without it, the whole country."),
      n: z.number().int().min(1).max(30).default(12),
    },
  }, async ({ flag, plant, n }) => {
    const s = await snapshots();
    const params = { l: s.latest };
    const since = new Date(s.latestIso + "T00:00:00Z"); since.setUTCDate(since.getUTCDate() - 90);
    params.since = ymd(since).replace(/-/g, "");
    params.until = s.latestIso.replace(/-/g, "");
    // Stock counts every material type a product is held under (spare parts are often held as spares);
    // only the "high" list is limited to finished goods.
    let stockWhere = `UPLOADED_DATE = @l`;
    // Nationally, demand is customer sales (own-warehouse moves removed). For one plant, demand is
    // everything that plant dispatched, including moves to other company warehouses.
    let demandWhere = `s.BillingDate >= @since AND s.BillingDate < DATEADD(day, 1, @until) AND s.SaleQuantity > 0`;
    if (plant) { params.plant = plant; stockWhere += " AND Plant = @plant"; demandWhere += " AND s.Plant = @plant AND ISNULL(s.InvoiceType,'') NOT IN ('ZCR3','ZFOC')"; }
    else demandWhere += " AND ISNULL(s.InvoiceType,'') NOT IN ('ZGST','ZCR3','ZFOC') AND ISNULL(s.RefDocType,'') NOT IN ('ZGST','ZCR3','ZFOC')";
    const cond = flag === "low" ? "WHERE d.daily > 0 AND ISNULL(st.qty,0) / d.daily < 15"
      : flag === "high" ? "WHERE st.is_fg = 1 AND st.qty > 0 AND (d.daily IS NULL OR d.daily = 0 OR st.qty / d.daily > 180)" : "WHERE st.is_fg = 1 OR d.daily > 0";
    const order = flag === "low" ? "d.daily DESC" : "ISNULL(st.val,0) DESC";
    const r = await cachedQuery(`
      WITH st AS (SELECT SKU, SUM(StockOnHand) AS qty, SUM(StockValue) AS val, MAX(CASE WHEN MaterialType IN ${FG} THEN 1 ELSE 0 END) AS is_fg FROM ${STOCK} WHERE ${stockWhere} GROUP BY SKU),
           d AS (SELECT s.ProductCode AS SKU, SUM(CAST(s.SaleQuantity AS decimal(18,2))) / 90.0 AS daily FROM dbo.Sales_Transactions_Detail s WHERE ${demandWhere} GROUP BY s.ProductCode)
      SELECT TOP (${n}) COALESCE(st.SKU, d.SKU) AS sku, MAX(p.Product_Description_With_Code) AS product, MAX(p.Business_Segment) AS segment,
             MAX(st.qty) AS stock, MAX(st.val) AS stock_value, MAX(d.daily) AS daily
      FROM st FULL JOIN d ON d.SKU = st.SKU
      LEFT JOIN dbo.PB_Product_Master p ON p.Product_Code = COALESCE(st.SKU, d.SKU)
      ${cond.replace(/st\.qty/g, "st.qty").replace(/d\.daily/g, "d.daily")}
      GROUP BY COALESCE(st.SKU, d.SKU), st.qty, st.val, st.is_fg, d.daily
      ORDER BY ${order}`, { params });
    return {
      answer: r.rows.map((x) => ({
        product: x.product || x.sku, segment: x.segment, stock_pieces: round(x.stock || 0), stock_value_lakh: round((x.stock_value || 0) / 1e5, 1),
        sells_per_day: round(x.daily || 0, 1), days_of_cover: x.daily > 0 ? round((x.stock || 0) / x.daily, 0) : null,
      })),
      receipt: receipt(key, "stock_cover", {
        data_as_of: s.latestIso, compared_with: `average daily ${plant ? `dispatches from ${plant}` : "customer sales"}, ${ymd(since)} to ${s.latestIso}`,
        rule: flag === "low" ? "Under 15 days of cover" : flag === "high" ? "Over 180 days of cover, or no sales in 90 days" : "All finished goods",
      }),
    };
  });

  tool("internal_transfers", {
    title: "Moves between company buildings",
    description: "Pieces moved between the company's own factories and warehouses (ZGST stock transfers), this period against the same dates last year, by sending plant or by month. Sales reports remove these moves.",
    inputSchema: {
      period: z.enum(["MTD", "QTD", "YTD"]).default("MTD"),
      by: z.enum(["plant", "month"]).default("plant"),
      top: z.number().int().min(3).max(25).default(10),
    },
  }, async ({ period, by, top }) => {
    const w = await windows(period);
    const dim = by === "plant" ? "s.Plant" : "CONVERT(char(7), s.BillingDate, 120)";
    const r = await cachedQuery(`SELECT TOP (${top + 1}) GROUPING(${dim}) AS is_total, ${dim} AS item,
        SUM(CASE WHEN s.BillingDate >= @cf THEN CAST(s.SaleQuantity AS decimal(18,2)) ELSE 0 END) AS cy,
        SUM(CASE WHEN s.BillingDate >= @cf THEN 0 ELSE CAST(s.SaleQuantity AS decimal(18,2)) END) AS py
      FROM dbo.Sales_Transactions_Detail s
      WHERE ((s.BillingDate >= @cf AND s.BillingDate < @ct) OR (s.BillingDate >= @pf AND s.BillingDate < @pt))
        AND (s.InvoiceType = 'ZGST' OR s.RefDocType = 'ZGST')
      GROUP BY GROUPING SETS ((${dim}), ()) ORDER BY GROUPING(${dim}) DESC, cy DESC`, { params: w.params });
    const total = r.rows.find((x) => x.is_total === 1) || { cy: 0, py: 0 };
    return {
      answer: { total_pieces: { this_period: round(total.cy), last_year: round(total.py), growth_pct: growth(total.cy, total.py) },
        [`by_${by}`]: r.rows.filter((x) => x.is_total !== 1).map((x) => ({ [by]: x.item, this_period: round(x.cy), last_year: round(x.py), growth_pct: growth(x.cy, x.py) })) },
      receipt: receipt(key, "internal_transfers", { data_as_of: w.data_as_of, this_period: w.this_period, compared_with: w.compared_with, rules_version: RULES_VERSION }),
    };
  });
}
