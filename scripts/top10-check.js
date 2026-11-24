// Top-10 products and customers for the Revenue (domestic) and Quantity pages.
import { runReadOnly } from "../src/db.js";
const W = { MTD: ["2026-11-01", "2026-11-08"], QTD: ["2026-10-01", "2026-11-08"], YTD: ["2026-04-01", "2026-11-08"] };
const QTY0 = `s.ItemCategory IN ('TANN','RENN') OR s.InvoiceType IN ('ZCR1','ZDR1','ZRK','ZDR3','ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY','ZCR1','ZDR1','ZRK','ZDR3')`;
const REV0 = `s.InvoiceType IN ('ZSAM','ZSRE','ZBEN','ZBPY') OR s.RefDocType IN ('ZSAM','ZSRE','ZBEN','ZBPY')`;
const QTY = `SUM(CASE WHEN ${QTY0} THEN 0 ELSE CAST(s.SaleQuantity AS decimal(18,2)) END * ISNULL(TRY_CAST(p.Equivalent_Qty_Factor AS decimal(18,4)),1))`;
const REV = `SUM(CASE WHEN ${REV0} THEN 0 ELSE CAST(s.BasicPrice AS decimal(18,2)) + CAST(s.QTY_DISCOUNT AS decimal(18,2)) END)`;
const jobs = [["Revenue", "MTD"], ["Revenue", "YTD"], ["Quantity", "MTD"], ["Quantity", "QTD"], ["Quantity", "YTD"]];
for (const [page, w] of jobs) {
  const [a, b] = W[w];
  const m = page === "Revenue" ? REV : QTY;
  const dom = page === "Revenue" ? "AND s.SalesOrg = 'DOM'" : "";
  for (const [label, key] of [["products", "p.Product_Description_With_Code"], ["customers", "c.BillToPartyName"]]) {
    const q = `SELECT TOP 10 ${key} AS name, ${m} AS v FROM dbo.Sales_Transactions_Detail s
      LEFT JOIN dbo.PB_Product_Master p ON p.Product_Code = s.ProductCode
      LEFT JOIN dbo.PB_Customer_Master c ON CAST(c.BillToParty AS varchar(20)) = s.CustomerCode
      WHERE s.BillingDate BETWEEN '${a}' AND '${b}' ${dom}
        AND s.InvoiceType NOT IN ('ZFOC','ZGST','ZCR3') AND s.RefDocType NOT IN ('ZFOC','ZGST','ZCR3')
      GROUP BY ${key} ORDER BY v DESC`;
    const r = await runReadOnly(q, { maxRows: 20 });
    const tot = r.rows.reduce((t, x) => t + Number(x.v), 0);
    console.log(`\n${page} ${w} top 10 ${label}: total ${Math.round(tot).toLocaleString("en-IN")}`);
    for (const x of r.rows) console.log(`  ${Math.round(x.v).toLocaleString("en-IN").padStart(16)}  ${x.name}`);
  }
}
process.exit();
