// Discovery records for one company, in SQLite: projects (workspaces), sessions, every turn, the facts drawn
// from them (with their source sentence and revisions) and open questions (gaps). Survives restarts.
import pack from "../src/company.cjs";

process.removeAllListeners("warning"); // node:sqlite prints an "experimental" notice on stderr
const { DatabaseSync } = await import("node:sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT, sponsor TEXT, coordinator TEXT, departments TEXT, template_version INTEGER, status TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, workspace_id TEXT, person TEXT, role TEXT, department TEXT, lang TEXT, topic TEXT,
  active_field TEXT, active_scope TEXT, active_question TEXT, pending TEXT DEFAULT '[]', asked TEXT DEFAULT '[]', status TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, session_id TEXT, at TEXT, speaker TEXT, text TEXT, intent TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS facts (n INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT, field TEXT, scope TEXT, value TEXT, status TEXT,
  revision INTEGER, supersedes INTEGER, author TEXT, department TEXT, source_turn TEXT, quote TEXT, created_at TEXT, confirmed_by TEXT, confirmed_at TEXT);
CREATE TABLE IF NOT EXISTS gaps (n INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT, field TEXT, scope TEXT, reason TEXT, owner_name TEXT,
  owner_department TEXT, question TEXT, status TEXT, source_turn TEXT, created_at TEXT, task_id TEXT);
CREATE TABLE IF NOT EXISTS kpi_reviews (n INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT, kpi_id TEXT, status TEXT, understanding TEXT, number TEXT,
  as_of TEXT, note TEXT, author TEXT, source_turn TEXT, created_at TEXT, current INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS skips (workspace_id TEXT, field TEXT, reason TEXT, by TEXT, at TEXT, PRIMARY KEY (workspace_id, field));
`;

export function openDiscovery(file = process.env.VAANI_DISCOVERY_DB || pack.data("discovery.sqlite")) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  // Sessions made before KPI walk-throughs existed get the extra columns.
  for (const [col, type] of [["mode", "TEXT DEFAULT 'interview'"], ["kpi_queue", "TEXT DEFAULT '[]'"], ["kpi_pos", "INTEGER DEFAULT 0"]])
    if (!db.prepare("PRAGMA table_info(sessions)").all().some((c) => c.name === col)) db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`);
  const J = (row, ...keys) => { if (row) for (const k of keys) if (row[k] != null) row[k] = JSON.parse(row[k]); return row; };
  return {
    db,
    one: (sql, ...a) => db.prepare(sql).get(...a),
    all: (sql, ...a) => db.prepare(sql).all(...a),
    run: (sql, ...a) => db.prepare(sql).run(...a),
    tx: (fn) => { db.exec("BEGIN"); try { const out = fn(); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } },
    session: (id) => J(db.prepare("SELECT * FROM sessions WHERE id = ?").get(id), "pending", "asked", "kpi_queue"),
    workspace: (id) => J(db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id), "departments"),
    close: () => db.close(),
  };
}
