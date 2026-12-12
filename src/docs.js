// The company's documents: product catalogues, price lists, scheme circulars, policies. They are placed in this
// company's private documents folder on this Mac (data/companies/<id>/documents/: PDF, Word, text or Markdown) and
// searched by words, so Vaani can answer "what are the selling points of the Svachh cooker" or "what does the Diwali
// scheme give dealers" from the paper itself, naming the file. Figures for sales still come only from the sales data.
// The index (documents.sqlite) is rebuilt for any file that is new or changed; nothing leaves the Mac.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import pack from "./company.cjs";
import { audited } from "./audit.js";

export const DOCS_DIR = () => process.env.VAANI_DOCS || pack.data("documents");
const INDEX = () => pack.data("documents.sqlite");
const KINDS = /\.(pdf|docx?|rtf|txt|md|csv)$/i;

function textOf(file) {
  try {
    if (/\.pdf$/i.test(file)) return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 64 << 20, timeout: 60000 });
    if (/\.(docx?|rtf)$/i.test(file)) return execFileSync("/usr/bin/textutil", ["-convert", "txt", "-stdout", file], { encoding: "utf8", maxBuffer: 64 << 20, timeout: 60000 });
    return fs.readFileSync(file, "utf8");
  } catch { return ""; }
}
// Pieces of about 900 characters on paragraph boundaries, each with its page (PDF pages are split by form feeds).
function pieces(text) {
  const out = [];
  text.split("\f").forEach((page, i) => {
    let cur = "";
    for (const para of page.split(/\n\s*\n/).map((p) => p.replace(/[ \t]+/g, " ").trim()).filter(Boolean)) {
      if (cur && cur.length + para.length > 900) { out.push({ page: i + 1, body: cur }); cur = cur.slice(-150); }
      cur = cur ? `${cur}\n${para}` : para;
    }
    if (cur.trim()) out.push({ page: i + 1, body: cur });
  });
  return out;
}

let db = null;
export function refreshIndex() {
  const dir = DOCS_DIR(); fs.mkdirSync(dir, { recursive: true });
  db ||= new DatabaseSync(INDEX());
  db.exec(`CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, mtime REAL, pieces INTEGER);
    CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(name, page UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2');`);
  const have = new Map(db.prepare("SELECT name, mtime FROM files").all().map((r) => [r.name, r.mtime]));
  const now = new Set();
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (KINDS.test(e.name)) now.add(p); } };
  walk(dir);
  let changed = 0;
  for (const p of now) {
    const name = path.relative(dir, p), mtime = fs.statSync(p).mtimeMs;
    if (have.get(name) === mtime) continue;
    const ps = pieces(textOf(p));
    db.exec("BEGIN");
    db.prepare("DELETE FROM chunks WHERE name = ?").run(name);
    const ins = db.prepare("INSERT INTO chunks (name, page, body) VALUES (?, ?, ?)");
    for (const x of ps) ins.run(name, x.page, x.body);
    db.prepare("INSERT OR REPLACE INTO files VALUES (?, ?, ?)").run(name, mtime, ps.length);
    db.exec("COMMIT"); changed++;
  }
  for (const name of have.keys()) if (!now.has(path.join(dir, name))) { db.prepare("DELETE FROM chunks WHERE name = ?").run(name); db.prepare("DELETE FROM files WHERE name = ?").run(name); changed++; }
  return { files: db.prepare("SELECT COUNT(*) AS n FROM files").get().n, changed };
}

/** Best matching pieces for a few search words (any of them; pieces with more of them rank first). */
export function searchDocs(query, n = 5) {
  const info = refreshIndex();
  if (!info.files) return { files: 0, results: [], note: "No company documents have been added yet. Product facts, price lists, schemes and policies can be answered once their documents are placed in Vaani's documents folder." };
  const STOP = new Set(["the", "of", "and", "is", "to", "in", "for", "what", "on", "with", "are", "how", "a", "an", "do", "does", "this", "that", "our", "we", "it", "be", "by", "or", "at", "as", "from", "about"]);
  const words = (String(query || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));
  if (!words.length) return { files: info.files, results: [] };
  const q = words.map((w) => `"${w.replace(/"/g, "")}"*`).join(" OR ");
  const rows = db.prepare(`SELECT name, page, snippet(chunks, 2, '', '', ' … ', 60) AS text, bm25(chunks) AS score FROM chunks WHERE chunks MATCH ? ORDER BY score LIMIT ?`).all(q, n);
  return { files: info.files, results: rows.map((r) => ({ document: r.name, page: Number(r.page), text: r.text })) };
}

export function registerDocs(server, key) {
  server.registerTool("search_documents", {
    title: "Search the company's documents",
    description: "Searches the company's own documents placed in Vaani (product catalogues, price lists, launch notes, scheme circulars, policies) and returns the best matching passages with the document name and page. Use it for product features and selling points, launch details, scheme rules and dates, prices and policies. Give a few plain search words (product names, scheme names, topics) in English. Quote what the passages say and name the document; if nothing matches, say the documents do not cover it. Never use it for sales figures.",
    inputSchema: { query: z.string().describe("A few search words"), n: z.number().int().min(1).max(10).default(5) },
  }, audited(key, "search_documents", async ({ query, n }) => ({ answer: searchDocs(query, n ?? 5), receipt: { tool: "search_documents", key: key.label, source: "Company documents on this computer" } })));
}
