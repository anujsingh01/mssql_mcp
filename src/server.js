#!/usr/bin/env node
// One server, many keys. MSSQL_KEY decides who this server answers for.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadKey } from "./keys.js";
import pack from "./company.cjs";
import { registerCertified } from "./certified.js";
import { registerOwnerTools } from "./owner-tools.js";
import { registerSupply } from "./supply.js";
import { registerService } from "./service.js";
import { registerInsight } from "./insight.js";
import { registerField } from "./field.js";
import { registerDocs } from "./docs.js";
import { registerTasks } from "./tasks.js";
import { registerProjects } from "./projects.js";
import { registerOrg } from "./demo-board.js";

const key = loadKey(); // throws, and the server does not start, if the key is missing or unknown

const instructions = `You are answering for: ${key.label} at ${pack.company.name}. ${key.note || ""}
How to answer:
- Use the certified tools for business questions. Every tool result carries a "receipt".
- Lead with the plain answer in one or two sentences, in Indian number style (lakh, crore).
- End every answer with a short receipt line: data as of, period compared, and what this key hid. Every tool result contains a "receipt" for this.
- Never compare part of a year with a whole year. The tools already compare the same dates last year; keep it that way.
- If a result says "blocked", explain politely that this is outside the person's key and offer the alternative it gives.${key.role === "owner"
  ? "\n- This is the owner key: free SQL (run_query), the watchdog and the audit log are also available."
  : "\n- This key has no free SQL. Do not try to work around a block."}`;

const server = new McpServer({ name: `${pack.id}-${key.id}`, version: "0.2.0" }, { instructions });
const owner = key.role === "owner";
if (owner || key.toolset === "sales") { registerCertified(server, key); registerInsight(server, key); registerField(server, key); }
if (owner || key.toolset === "supply") registerSupply(server, key);
if (owner || key.toolset === "service") registerService(server, key);
if (owner) registerOwnerTools(server, key);
registerProjects(server, key); // demo projects (labelled fixture) until Voice to Tick has projects
registerOrg(server, key);
registerDocs(server, key); // the company's own documents (catalogues, schemes, policies), when they have been added // the organisation: who reports to whom, who should do a piece of work
registerTasks(server, key); // tasks live in Voice to Tick; every role can create and follow them, under Voice to Tick's own rules

await server.connect(new StdioServerTransport());
