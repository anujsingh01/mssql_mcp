// Vaani's own tools against numbers printed in "Sales Dashboards.pdf" (sales up to 8 Nov 2026), from the morning copy:
// the cards, a region, a branch, an exact date range, and the two export offices kept out of the regions.
process.env.VAANI_COMPANY ||= "ttk-prestige"; process.env.VAANI_LOCAL_ONLY = "1";
const { loadKey } = await import("../src/keys.js");
const { registerCertified } = await import("../src/certified.js");
const h = {}; registerCertified({ registerTool: (n, _d, fn) => { h[n] = fn; } }, loadKey("owner"));
const J = async (n, a) => { const r = await h[n](a); if (r.isError) return { error: r.content[0].text }; return JSON.parse(r.content[0].text); };
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`   FAIL  ${name}${detail ? "  — " + detail : ""}`); } };
const near = (v, d, pct = 0.5) => Math.abs(v - d) <= Math.abs(d) * pct / 100;
const AS = "2026-11-08";
const ytd = (await J("sales_summary", { period: "YTD", as_of: AS })).answer;
check("Revenue year to date matches the dashboard card (₹22,941 M)", near(ytd.domestic_revenue.this_period.rupees / 1e6, 22941), ytd.domestic_revenue.this_period.rupees);
check("Revenue last year, same dates, matches (₹17,695 M)", near(ytd.domestic_revenue.same_dates_last_year.rupees / 1e6, 17695));
check("Pieces year to date match (23,180 K)", near(ytd.pieces.this_period / 1e3, 23180));
const south = (await J("sales_summary", { period: "YTD", as_of: AS, region: "South" })).answer;
check("South pieces leave out the export offices, as the dashboard does (11,300,797)", south.pieces.this_period === 11300797, south.pieces.this_period);
const reg = (await J("why_did_it_move", { period: "YTD", as_of: AS, measure: "quantity", by: "region", top: 8 })).answer.biggest_causes;
check("Split by region shows the export offices on their own line", reg.some((x) => x.region === "Export offices") && reg.find((x) => x.region === "South")?.this_period === 11300797);
const blr = (await J("sales_summary", { period: "YTD", as_of: AS, branch: "Bangalore" })).answer;
check("Bangalore revenue matches the branch table (₹3,693.6 M)", near(blr.domestic_revenue.this_period.rupees / 1e6, 3693.6));
const nov = await J("sales_summary", { period: "YTD", from: "2026-11-01", as_of: AS });
check("An exact range (1 to 8 November) matches the month-to-date card (₹690 M)", near(nov.answer.domestic_revenue.this_period.rupees / 1e6, 690, 0.8) && nov.receipt.this_period === "2026-11-01 to 2026-11-08", nov.receipt?.this_period);
const q = (await J("sales_summary", { period: "YTD", from: "2026-10-01", as_of: AS })).answer;
check("1 October to 8 November matches the quarter card (4,198 K pieces)", near(q.pieces.this_period / 1e3, 4198));
const long = await J("sales_summary", { period: "YTD", from: "2024-01-01", as_of: AS });
check("A range longer than a year is refused plainly", /at most a year/.test(long.error || ""));
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
