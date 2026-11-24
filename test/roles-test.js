// Checks the region, channel and segment keys on live data.  Usage: node test/roles-test.js  (needs the VPN)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
const server = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "src/server.js");
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const connect = async (k) => { const c = new Client({ name: "roles", version: "1" }); await c.connect(new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: k, MSSQL_QUERY_TIMEOUT_SECONDS: "180" } })); return c; };
const call = async (c, n, a = {}) => JSON.parse((await c.callTool({ name: n, arguments: a }, undefined, { timeout: 300000 })).content[0].text);
const owner = await connect("owner");
const ownSouth = await call(owner, "sales_summary", { period: "YTD", region: "South" });
const ownEcom = await call(owner, "top_list", { period: "YTD", kind: "customers", measure: "revenue", n: 3, channel: "E-Comm B2C" });

const south = await connect("region-south");
const s = await call(south, "sales_summary", { period: "YTD" });
check("South head total equals owner's South filter", s.answer.pieces.this_period === ownSouth.answer.pieces.this_period, `${s.answer.pieces.this_period} vs ${ownSouth.answer.pieces.this_period}`);
check("South head asking for North is blocked", (await call(south, "sales_summary", { region: "North" })).blocked === true);
const sr = await call(south, "branch_rank", { period: "YTD" });
check("South head ranks only South branches", sr.answer.ranking.every((x) => x.region === "South"), `${sr.answer.ranking.length} branches`);
check("South receipt says what was hidden", /regions other than South/.test(s.receipt.your_key_hid), s.receipt.your_key_hid);

const ecom = await connect("channel-ecommerce");
const e = await call(ecom, "why_did_it_move", { period: "YTD", by: "channel" });
const chans = e.answer.biggest_causes.map((x) => x.channel);
check("E-commerce head sees only e-commerce channels", chans.every((c) => ["E-Comm B2B", "E-Comm B2C", "Q COM B2B"].includes(c)), chans.join(", "));
check("E-commerce head asking for ARD is blocked", (await call(ecom, "sales_summary", { channel: "ARD" })).blocked === true);
const et = await call(ecom, "top_list", { period: "YTD", kind: "customers", measure: "revenue", n: 3, channel: "E-Comm B2C" });
check("E-commerce top customers match the owner's", et.answer[0]?.customer_code === ownEcom.answer[0]?.customer_code, et.answer[0]?.name);

const appl = await connect("segment-appliances");
const a = await call(appl, "why_did_it_move", { period: "YTD", by: "segment" });
check("Appliances head sees only the Appliances segment", a.answer.biggest_causes.every((x) => x.segment === "APPLIANCES"), a.answer.biggest_causes.map((x) => x.segment).join(", "));

const sales = await connect("sales-head");
const st = (await sales.listTools()).tools.map((t) => t.name);
check("Head of Sales has no free SQL", !st.includes("run_query"), st.join(", "));
console.log(`\n${pass} passed, ${fail} failed`);
for (const c of [owner, south, ecom, appl, sales]) await c.close();
process.exit(fail ? 1 : 0);
