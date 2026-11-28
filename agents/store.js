// The case store: cases, incoming events, proposals, approvals, versioned rules and receipts, kept in SQLite
// so a case resumes after a restart and can always show which evidence and which rule it used.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pack from "../src/company.cjs";

process.removeAllListeners("warning"); // node:sqlite prints an "experimental" notice on stderr
const { DatabaseSync } = await import("node:sqlite");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY, received_at TEXT, kind TEXT, name TEXT, case_id TEXT);
CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, case_key TEXT UNIQUE, department TEXT, goal TEXT, owner_role TEXT,
  branch TEXT, record_type TEXT, record_id TEXT, status TEXT, waiting_on TEXT, waiting_reason TEXT, due_at TEXT,
  parent_id TEXT, evidence TEXT, evidence_rev INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS history (n INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT, at TEXT, actor TEXT, what TEXT, detail TEXT);
CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_key TEXT, version INTEGER, agent TEXT, action TEXT,
  branches TEXT, mode TEXT, author TEXT, reason TEXT, effective_at TEXT, superseded_at TEXT);
CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, case_id TEXT, agent TEXT, action TEXT, branch TEXT, record_id TEXT,
  payload TEXT, payload_hash TEXT, evidence_rev INTEGER, mode TEXT, rule_ids TEXT, status TEXT, reason TEXT, expires_at TEXT,
  created_at TEXT, decided_by TEXT, decided_at TEXT);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS receipts (n INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT, at TEXT, outcome TEXT, provider_ref TEXT, detail TEXT);
`;

export function openStore(file = process.env.VAANI_CASES_DB || pack.data("cases.sqlite")) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const J = (row, ...keys) => { if (row) for (const k of keys) if (row[k] != null) row[k] = JSON.parse(row[k]); return row; };
  return {
    db,
    one: (sql, ...a) => db.prepare(sql).get(...a),
    all: (sql, ...a) => db.prepare(sql).all(...a),
    run: (sql, ...a) => db.prepare(sql).run(...a),
    getCase: (id) => J(db.prepare("SELECT * FROM cases WHERE id = ?").get(id), "evidence"),
    getProposal: (id) => J(db.prepare("SELECT * FROM proposals WHERE id = ?").get(id), "payload", "rule_ids"),
    history: (caseId) => db.prepare("SELECT at, actor, what, detail FROM history WHERE case_id = ? ORDER BY n").all(caseId).map((r) => J(r, "detail")),
    note: (caseId, at, actor, what, detail = null) => db.prepare("INSERT INTO history (case_id, at, actor, what, detail) VALUES (?, ?, ?, ?, ?)").run(caseId, at, actor, what, detail && JSON.stringify(detail)),
    getMeta: (k) => { const r = db.prepare("SELECT v FROM meta WHERE k = ?").get(k); return r ? JSON.parse(r.v) : null; },
    setMeta: (k, v) => db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v)),
    close: () => db.close(),
  };
}
