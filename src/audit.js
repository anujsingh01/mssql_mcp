// Every tool call is written to the company's audit log (data/companies/<id>/audit.jsonl): who, when, which tool, what was asked, what happened.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pack from "./company.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const AUDIT_FILE = process.env.MSSQL_AUDIT_FILE || pack.data("audit.jsonl");

export class Blocked extends Error {
  constructor(message, alternative) { super(message); this.alternative = alternative; }
}

export function writeAudit(entry) {
  try {
    fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
    fs.appendFileSync(AUDIT_FILE, JSON.stringify({ ts: new Date().toISOString(), company: pack.id, ...entry }) + "\n");
  } catch { /* never let logging break an answer */ }
}

export function readAudit({ limit = 50, key, outcome } = {}) {
  if (!fs.existsSync(AUDIT_FILE)) return [];
  const rows = fs.readFileSync(AUDIT_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return rows.filter((r) => (!key || r.key === key) && (!outcome || r.outcome === outcome)).slice(-limit).reverse();
}

const asText = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });

/** Wraps a tool handler: logs the call, turns Blocked into a polite refusal, errors into an error result. */
export function audited(key, tool, fn) {
  return async (args = {}) => {
    const started = Date.now();
    try {
      const result = await fn(args);
      writeAudit({ key: key.id, tool, args, outcome: "ok", ms: Date.now() - started });
      return asText(result);
    } catch (e) {
      if (e instanceof Blocked) {
        writeAudit({ key: key.id, tool, args, outcome: "blocked", reason: e.message, ms: Date.now() - started });
        return asText({ blocked: true, reason: e.message, what_you_can_do_instead: e.alternative || null, note: "This request was recorded in the owner's audit log." });
      }
      writeAudit({ key: key.id, tool, args, outcome: "error", error: String(e.message || e), ms: Date.now() - started });
      return { isError: true, content: [{ type: "text", text: `Error: ${e.message || e}` }] };
    }
  };
}
