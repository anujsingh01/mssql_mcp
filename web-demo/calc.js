#!/usr/bin/env node
// The only tool Vaani has when it works on records the person supplied: exact arithmetic and clock sums, done in code
// so no figure in such an answer is worked out "in the head". It reads no company data and changes nothing.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Numbers, + - * / ( ), and the functions below. "HH:MM" clock times become minutes; a result named as a time
// (name ends in _time or _at) is shown as HH:MM again. Nothing else is accepted, so nothing else can run.
const FUNCS = { ceil: Math.ceil, floor: Math.floor, round: Math.round, max: Math.max, min: Math.min, abs: Math.abs,
  // smallest multiple of `size` that covers `n` (whole packs, boxes, cartons)
  packs: (n, size) => Math.ceil(n / size) * size };
const toMin = (h, m) => Number(h) * 60 + Number(m);
const asClock = (v) => { const d = ((Math.round(v) % 1440) + 1440) % 1440; return `${String(Math.floor(d / 60)).padStart(2, "0")}:${String(d % 60).padStart(2, "0")}`; };

function evaluate(expr, vars) {
  // Commas only separate function arguments; numbers are written without them (1000, not 1,000).
  let src = String(expr).replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (m, h, mi) => String(toMin(h, mi)));
  const toks = src.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),]|\S/g) || [];
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const expect = (t) => { if (next() !== t) throw new Error(`expected "${t}" in: ${expr}`); };
  function primary() {
    const t = next();
    if (t === undefined) throw new Error(`incomplete: ${expr}`);
    if (/^\d/.test(t)) return Number(t);
    if (t === "(") { const v = sum(); expect(")"); return v; }
    if (t === "-") return -primary();
    if (t === "+") return primary();
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === "(") {
        const f = FUNCS[t]; if (!f) throw new Error(`unknown function "${t}"`);
        next(); const args = [];
        if (peek() !== ")") { args.push(sum()); while (peek() === ",") { next(); args.push(sum()); } }
        expect(")"); return f(...args);
      }
      if (t in vars) return vars[t];
      throw new Error(`unknown name "${t}" (define it in an earlier step)`);
    }
    throw new Error(`can't read "${t}" in: ${expr}`);
  }
  function product() { let v = primary(); while (peek() === "*" || peek() === "/") { const op = next(), r = primary(); if (op === "/" && r === 0) throw new Error("division by zero"); v = op === "*" ? v * r : v / r; } return v; }
  function sum() { let v = product(); while (peek() === "+" || peek() === "-") { const op = next(), r = product(); v = op === "+" ? v + r : v - r; } return v; }
  const v = sum(); if (i < toks.length) throw new Error(`unexpected "${toks[i]}" in: ${expr}`);
  return v;
}

const server = new McpServer({ name: "records-calc", version: "1.0.0" }, { instructions: "Exact arithmetic for answers built only from records the person supplied. Work out every figure here." });
server.tool("calculate",
  "Work out figures exactly. Give named steps in order; a later step may use an earlier step's name. Write numbers without commas (1000, not 1,000); commas only separate function arguments. " +
  "Clock times are written HH:MM and count as minutes since midnight (17:00 - 30 = 16:30 when the result's name ends in _time or _at). " +
  "Functions: ceil, floor, round, max, min, abs, packs(n, size) = the smallest whole number of packs of `size` covering n, in units. " +
  "Example steps: open = 1000 - 600; open_value = open * 5000; staging_done_time = 17:00 - 30; release_time = staging_done_time - 150; request = packs(280, 50).",
  { steps: z.array(z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), expression: z.string().max(300) })).min(1).max(40) },
  async ({ steps }) => {
    const vars = {}, out = [];
    for (const s of steps) {
      try {
        const v = evaluate(s.expression, vars); vars[s.name] = v;
        const clock = /(_time|_at)$/i.test(s.name);
        out.push({ name: s.name, expression: s.expression, value: clock ? asClock(v) : Number.isInteger(v) ? v : Number(v.toFixed(4)) });
      } catch (e) { out.push({ name: s.name, expression: s.expression, error: String(e.message) }); }
    }
    return { content: [{ type: "text", text: JSON.stringify({ results: out }) }] };
  });
await server.connect(new StdioServerTransport());
