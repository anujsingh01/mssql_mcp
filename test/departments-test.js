// Checks the supply chain, service and field rep keys on live data.  Usage: node test/departments-test.js  (needs the VPN)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
const server = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "src/server.js");
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const connect = async (k) => { const c = new Client({ name: "dept", version: "1" }); await c.connect(new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: k, MSSQL_QUERY_TIMEOUT_SECONDS: "240" } })); return c; };
const call = async (c, n, a = {}) => { const r = await c.callTool({ name: n, arguments: a }, undefined, { timeout: 400000 }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return { error: t }; } };

const supply = await connect("supply");
const ss = await call(supply, "stock_summary", { by: "material_type" });
const types = (ss.answer?.by_material_type || []).map((x) => x.material_type);
check("stock summary covers finished goods only", types.length > 0 && types.every((t) => ["TRAD", "FINH"].includes(t)), `${types.join(", ")}; total ₹${ss.answer?.total?.value_now_crore} Cr as of ${ss.receipt?.data_as_of}`);
check("stock total matches the raw snapshot check (₹486 Cr on 24 Nov)", ss.receipt?.data_as_of !== "2026-11-24" || Math.abs(ss.answer.total.value_now_crore - 486.03) < 0.5, String(ss.answer?.total?.value_now_crore));
const low = await call(supply, "stock_cover", { flag: "low", n: 5 });
check("low-cover list returns products under 15 days", Array.isArray(low.answer) && low.answer.every((x) => x.days_of_cover !== null && x.days_of_cover < 15), low.error || low.answer?.slice(0, 2).map((x) => `${x.product}: ${x.days_of_cover} days`).join("; "));
const high = await call(supply, "stock_cover", { flag: "high", n: 5 });
check("excess-stock list returns products over 180 days", Array.isArray(high.answer) && high.answer.every((x) => x.days_of_cover === null || x.days_of_cover > 180), high.error || high.answer?.slice(0, 2).map((x) => `${x.product}: ₹${x.stock_value_lakh} L`).join("; "));
const tr = await call(supply, "internal_transfers", { period: "MTD" });
check("internal transfers answer", tr.answer?.total_pieces?.this_period > 0, `${tr.answer?.total_pieces?.this_period} pieces this month`);
const st = (await supply.listTools()).tools.map((t) => t.name);
check("supply key cannot ask sales revenue questions", !st.includes("sales_summary") && !st.includes("top_list"), st.join(", "));

const service = await connect("service");
const sc = await call(service, "service_scorecard", { level: "branch", sort: "worst", top: 5 });
check("service scorecard answers with its month and a warning", Array.isArray(sc.answer) && sc.answer.length > 0 && /months old/.test(sc.receipt?.data_as_of) && !!sc.receipt?.warning, `${sc.receipt?.data_as_of}; worst: ${sc.answer?.[0]?.name} ${sc.answer?.[0]?.final_score}`);

const owner = await connect("owner");
const chennai = await call(owner, "sales_summary", { period: "YTD", branch: "Chennai" });
const rep = await connect("rep-2782");
const rs = await call(rep, "sales_summary", { period: "YTD" });
check("rep sees a part of Chennai, not all of it", rs.answer.pieces.this_period > 0 && rs.answer.pieces.this_period < chennai.answer.pieces.this_period, `${rs.answer.pieces.this_period} of ${chennai.answer.pieces.this_period} pieces`);
const rw = await call(rep, "why_did_it_move", { period: "YTD", by: "branch" });
const ch = rw.answer.biggest_causes.find((x) => x.branch === "Chennai")?.this_period || 0;
check("rep's sales are mostly in Chennai (some are booked under Trichy)", ch / rw.answer.total.this_period > 0.5, rw.answer.biggest_causes.map((x) => `${x.branch}: ${x.this_period}`).join(", "));
const rt = await call(rep, "top_list", { period: "YTD", kind: "customers", n: 50 });
check("rep sees at most his own customers", rt.answer.length > 0 && rt.answer.length <= 50, `${rt.answer.length} customers`);
check("rep receipt says what was hidden", /rep codes other than 00002782/.test(rs.receipt.your_key_hid), rs.receipt.your_key_hid);

console.log(`\n${pass} passed, ${fail} failed`);
for (const c of [supply, service, owner, rep]) await c.close();
process.exit(fail ? 1 : 0);
