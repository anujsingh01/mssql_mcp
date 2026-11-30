// Proves the morning copy gives the same answers as the live database, for every sales question and key.
// Usage: node test/local-vs-live.js   (needs the VPN and a fresh copy: node scripts/sync-local.js)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
const server = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "src/server.js");
const AS_OF = process.env.AS_OF || "2026-11-23"; // a finished day, so late-arriving lines cannot differ
const connect = async (k, live) => { const c = new Client({ name: "cmp", version: "1" }); await c.connect(new StdioClientTransport({ command: "node", args: [server], env: { ...process.env, MSSQL_KEY: k, MSSQL_QUERY_TIMEOUT_SECONDS: "300", ...(live ? { VAANI_LIVE_ONLY: "1" } : {}) } })); return c; };
const call = async (c, n, a) => { const t = Date.now(); const r = await c.callTool({ name: n, arguments: a }, undefined, { timeout: 600000 }); return { j: JSON.parse(r.content[0].text), ms: Date.now() - t }; };
function diff(a, b, p = "") {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= Math.max(1, Math.abs(a) * 1e-6) ? [] : [`${p}: ${a} vs ${b}`];
  if (a && b && typeof a === "object") { const ks = new Set([...Object.keys(a), ...Object.keys(b)]); return [...ks].flatMap((k) => diff(a[k], b[k], `${p}.${k}`)); }
  return a === b ? [] : [`${p}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
}
const CASES = [
  ["sales_summary", { period: "YTD", as_of: AS_OF }], ["sales_summary", { period: "MTD", as_of: AS_OF, channel: "ARD" }],
  ["why_did_it_move", { period: "QTD", measure: "revenue", by: "channel", as_of: AS_OF }], ["why_did_it_move", { period: "YTD", measure: "quantity", by: "product", top: 5, as_of: AS_OF }],
  ["why_did_it_move", { period: "MTD", measure: "revenue", by: "customer", top: 5, as_of: AS_OF }],
  ["branch_rank", { period: "YTD", measure: "quantity", as_of: AS_OF }],
  ["sales_summary", { period: "DAY", as_of: AS_OF }], ["why_did_it_move", { period: "WEEK", measure: "revenue", by: "branch", as_of: AS_OF }],
  ["top_list", { period: "MTD", measure: "revenue", kind: "customers", n: 5, as_of: AS_OF }], ["top_list", { period: "YTD", measure: "quantity", kind: "products", n: 5, as_of: AS_OF }],
  ["lost_customers", { n: 5 }],
];
const KEYS = ["finance", "branch-chennai", "region-south", "channel-ecommerce", "segment-appliances", "rep-2782"];
let pass = 0, fail = 0, msLive = 0, msLocal = 0, nLocal = 0;
for (const k of KEYS) {
  const [live, copy] = [await connect(k, true), await connect(k, false)];
  for (const [tool, args] of CASES) {
    const a = await call(live, tool, args), b = await call(copy, tool, args);
    msLive += a.ms; msLocal += b.ms; nLocal++;
    const fromCopy = /Morning copy/.test(b.j.receipt?.source || "");
    const d = a.j.blocked || b.j.blocked ? (a.j.blocked === b.j.blocked ? [] : ["blocked differs"]) : diff(a.j.answer, b.j.answer);
    const ok = d.length === 0 && (fromCopy || a.j.blocked);
    ok ? pass++ : fail++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${k.padEnd(19)} ${tool.padEnd(16)} live ${String(a.ms).padStart(6)} ms  copy ${String(b.ms).padStart(5)} ms${fromCopy ? "" : "  (copy NOT used)"}${d.length ? "  " + d.slice(0, 3).join("; ") : ""}`);
  }
  await live.close(); await copy.close();
}
console.log(`\n${pass} passed, ${fail} failed · average live ${Math.round(msLive / nLocal)} ms, copy ${Math.round(msLocal / nLocal)} ms`);
process.exit(fail ? 1 : 0);
