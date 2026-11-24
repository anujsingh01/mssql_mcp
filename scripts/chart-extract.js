// Pulls a monthly summary of raw sales, with and without the Power BI filters,
// so every dashboard chart can be rebuilt offline.  Usage: node scripts/chart-extract.js
import fs from "node:fs";
import { runReadOnly } from "../src/db.js";

const months = [];
for (let d = new Date(Date.UTC(2025, 3, 1)); d <= new Date(Date.UTC(2026, 10, 1)); d.setUTCMonth(d.getUTCMonth() + 1)) {
  months.push(d.toISOString().slice(0, 10));
}
const EXCL = `CASE WHEN s.InvoiceType IN ('ZGST') OR s.RefDocType IN ('ZGST') THEN 'ZGST'
                   WHEN s.InvoiceType IN ('ZCR3') OR s.RefDocType IN ('ZCR3') THEN 'ZCR3'
                   WHEN s.InvoiceType IN ('ZFOC') OR s.RefDocType IN ('ZFOC') THEN 'ZFOC' ELSE 'kept' END`;
const QTY0 = `s.ItemCategory IN ('TANN','RENN') OR s.InvoiceType IN ('ZCR1','ZDR1','ZRK','ZDR3','ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY','ZCR1','ZDR1','ZRK','ZDR3')`;
const REV0 = `s.InvoiceType IN ('ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY')`;
const EQF = `ISNULL(TRY_CAST(p.Equivalent_Qty_Factor AS decimal(18,4)), 1)`;
const D = (c) => `CAST(${c} AS decimal(18,2))`;

const out = [];
for (const m of months) {
  const q = `
  SELECT LEFT(CONVERT(varchar(10), s.BillingDate, 120), 7) AS mon,
         CASE WHEN DAY(s.BillingDate) <= 8 THEN 1 ELSE 0 END AS early,
         s.SalesOrg AS org, ${EXCL} AS excl,
         p.Business_Segment AS seg, p.Product_Category AS cat,
         COALESCE(NULLIF(c.Channel,''), CASE WHEN s.SalesOrg='EXP' THEN 'Exports' END) AS ch,
         b.Region AS region, b.[Branch Name] AS branch,
         SUM(CASE WHEN ${QTY0} THEN 0 ELSE ${D("s.SaleQuantity")} END * ${EQF}) AS qty,
         SUM(CASE WHEN ${QTY0} THEN 0 ELSE ${D("s.SaleQuantity")} END) AS qty_woc,
         SUM(CASE WHEN ${REV0} THEN 0 ELSE ${D("CASE WHEN s.SalesOrg='DOM' THEN s.BasicPrice ELSE s.GrossSalesRevenue END")} + ${D("s.QTY_DISCOUNT")} END) AS rev,
         SUM(${D("s.SaleQuantity")}) AS raw_qty,
         SUM(${D("s.GrossSalesRevenue")}) AS raw_gross,
         SUM(${D("s.BasicPrice")}) AS raw_basic,
         COUNT(*) AS n
  FROM dbo.Sales_Transactions_Detail s
  LEFT JOIN dbo.PB_Product_Master p ON p.Product_Code = s.ProductCode
  LEFT JOIN dbo.PB_Customer_Master c ON CAST(c.BillToParty AS varchar(20)) = s.CustomerCode
  LEFT JOIN dbo.[Branch (MIS)] b ON b.[Branch Code] = s.BranchCode
  WHERE s.BillingDate >= '${m}' AND s.BillingDate < DATEADD(month, 1, '${m}')
  GROUP BY LEFT(CONVERT(varchar(10), s.BillingDate, 120), 7), CASE WHEN DAY(s.BillingDate) <= 8 THEN 1 ELSE 0 END,
           s.SalesOrg, ${EXCL}, p.Business_Segment, p.Product_Category,
           COALESCE(NULLIF(c.Channel,''), CASE WHEN s.SalesOrg='EXP' THEN 'Exports' END), b.Region, b.[Branch Name]`;
  const r = await runReadOnly(q, { maxRows: 1000000 });
  out.push(...r.rows);
  console.error(`${m}: ${r.rowCount} groups, ${r.elapsedMs} ms`);
}
fs.writeFileSync("data/cube.json", JSON.stringify(out));
console.error(`wrote data/cube.json, ${out.length} rows`);
process.exit();
