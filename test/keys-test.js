// Starts the server once per key and asks the same questions, to prove each key sees only what it should.
// Usage: node test/keys-test.js     (needs the VPN)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = path.join(root, "src/server.js");
let pass = 0, failN = 0;
const check = (label, ok, info = "") => { ok ? pass++ : failN++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${info ? "  — " + info : ""}`); };

// 1. No key, or a wrong key: the server must refuse to start.
for (const env of [{}, { MSSQL_KEY: "nobody" }]) {
  const r = spawnSync("node", [server], { env: { ...process.env, MSSQL_KEY: "", ...env }, encoding: "utf8", timeout: 10000 });
  check(`server refuses to start with key "${env.MSSQL_KEY ?? "(none)"}"`, r.status !== 0 && /MSSQL_KEY|Unknown key/.test(r.stderr));
}

async function connect(keyId) {
  const t = new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: keyId, MSSQL_QUERY_TIMEOUT_SECONDS: "180" } });
  const c = new Client({ name: "keys-test", version: "1" });
  await c.connect(t);
  return c;
}
const call = async (c, name, args = {}) => {
  const t0 = Date.now();
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
  const txt = r.content?.[0]?.text ?? "";
  let json = null; try { json = JSON.parse(txt); } catch {}
  return { r, txt, json, ms: Date.now() - t0 };
};

// 2. Owner
const owner = await connect("owner");
const ot = (await owner.listTools()).tools.map((t) => t.name);
check("owner has free SQL, watchdog and audit log", ["run_query", "watchdog", "audit_log", "sales_summary"].every((n) => ot.includes(n)), ot.join(", "));
const os = await call(owner, "sales_summary", { period: "YTD", as_of: "2026-11-08" });
const q = os.json?.answer?.pieces?.this_period, rv = os.json?.answer?.domestic_revenue?.this_period?.rupees;
console.log(`      owner YTD to 8 Nov: ${q?.toLocaleString("en-IN")} pieces, ₹${os.json?.answer?.domestic_revenue?.this_period?.crore} Cr (${os.ms} ms)`);
check("owner YTD pieces match last week's verified total (23,179,854)", Math.abs(q - 23179854) <= 23179854 * 0.002, String(q));
check("owner YTD revenue matches last week's verified total (₹22,960.6 M)", Math.abs(rv - 22960.6e6) <= 22960.6e6 * 0.002, String(rv));
check("answer carries a receipt", !!os.json?.receipt?.data_as_of && os.json.receipt.compared_with === "2025-04-01 to 2025-11-08", os.json?.receipt?.compared_with);
const orank = await call(owner, "branch_rank", { period: "YTD", measure: "quantity" });
check("owner sees the full branch ranking", (orank.json?.answer?.ranking?.length || 0) > 20, `${orank.json?.answer?.ranking?.length} branches`);
const och = await call(owner, "sales_summary", { period: "YTD", branch: "Chennai" });

// 3. Chennai branch
const br = await connect("branch-chennai");
const bt = (await br.listTools()).tools.map((t) => t.name);
check("branch key has no free SQL, watchdog or audit log", !["run_query", "list_tables", "describe_table", "sample_rows", "list_databases", "watchdog", "audit_log"].some((n) => bt.includes(n)), bt.join(", "));
const bs = await call(br, "sales_summary", { period: "YTD" });
check("branch total equals owner's Chennai filter", bs.json?.answer?.pieces?.this_period === och.json?.answer?.pieces?.this_period,
  `${bs.json?.answer?.pieces?.this_period} vs ${och.json?.answer?.pieces?.this_period}`);
const bOther = await call(br, "sales_summary", { period: "YTD", branch: "Hyderabad" });
check("branch asking for Hyderabad is blocked", bOther.json?.blocked === true, bOther.json?.reason);
const bReg = await call(br, "top_list", { region: "South" });
check("branch asking for the whole South is blocked", bReg.json?.blocked === true);
const bSql = await br.callTool({ name: "run_query", arguments: { sql: "SELECT 1" } }).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
check("branch calling free SQL is refused", bSql.isError === true, bSql.content?.[0]?.text?.slice(0, 80));
const brank = await call(br, "branch_rank", { period: "YTD", measure: "quantity" });
const mine = brank.json?.answer?.[0];
const ownerChennai = orank.json?.answer?.ranking?.find((x) => x.branch === "Chennai");
check("branch sees only its own rank", Array.isArray(brank.json?.answer) && brank.json.answer.length === 1 && !brank.txt.includes("Hyderabad") && !("ranking" in (brank.json.answer || {})),
  mine ? `Chennai is ${mine.your_rank} of ${mine.out_of}, ${mine.band}, ${mine.your_growth_pct}%` : brank.txt.slice(0, 200));
check("branch rank agrees with the owner's full table", mine?.your_rank === ownerChennai?.rank);
const bwhy = await call(br, "why_did_it_move", { period: "YTD", by: "branch" });
check("why_did_it_move by branch shows Chennai only", (bwhy.json?.answer?.biggest_causes || []).every((x) => x.branch === "Chennai"), JSON.stringify(bwhy.json?.answer?.biggest_causes?.map((x) => x.branch)));
const blost = await call(br, "lost_customers", {});
check("lost customers are all Chennai", (blost.json?.answer || []).every((x) => x.branch === "Chennai"), `${blost.json?.answer?.length} customers (${blost.ms} ms)`);

// 4. Owner reads the log and runs the watchdog
const log = await call(owner, "audit_log", { key: "branch-chennai", outcome: "blocked" });
check("owner's audit log shows the branch's blocked requests", (log.json?.entries?.length || 0) >= 2, `${log.json?.entries?.length} blocked entries`);
const wd = await call(owner, "watchdog");
check("watchdog runs", !!wd.json?.summary, `${wd.json?.summary} (${wd.ms} ms)`);

console.log(`\n${pass} passed, ${failN} failed`);
await owner.close(); await br.close();
process.exit(failN ? 1 : 0);
