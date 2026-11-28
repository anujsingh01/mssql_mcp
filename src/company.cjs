// Which company this process serves, where its pack lives (companies/<id>/) and where its data lives
// (data/companies/<id>/). One process serves one company; every company's files are kept apart.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const COMPANIES = path.join(ROOT, "companies");
const id = process.env.VAANI_COMPANY || "ttk-prestige";
if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Company id "${id}" may use only lowercase letters, digits and hyphens.`);
const dir = path.join(COMPANIES, id);
if (!fs.existsSync(path.join(dir, "company.json"))) throw new Error(`No company pack for "${id}" (looked in ${dir}).`);
const DATA = path.join(ROOT, "data", "companies", id);

const file = (...parts) => path.join(dir, ...parts);
const json = (...parts) => JSON.parse(fs.readFileSync(file(...parts), "utf8"));
const company = json("company.json");
/** A file in this company's own data folder (created on first use). */
const data = (...parts) => { fs.mkdirSync(DATA, { recursive: true }); return path.join(DATA, ...parts); };

/** The company register: every pack in companies/. */
function listCompanies() {
  return fs.readdirSync(COMPANIES).filter((d) => fs.existsSync(path.join(COMPANIES, d, "company.json")))
    .map((d) => { const c = JSON.parse(fs.readFileSync(path.join(COMPANIES, d, "company.json"), "utf8")); return { id: c.id, name: c.name, status: c.status }; });
}

// TTK's files from before each company had its own folder are moved in once.
if (id === "ttk-prestige") {
  for (const [from, to] of [["data/local.sqlite", "local.sqlite"], ["data/projects-state.json", "projects-state.json"], ["logs/audit.jsonl", "audit.jsonl"],
    ["data/cases.sqlite", "cases.sqlite"], ["data/finance-service-state.json", "finance-service-state.json"]]) {
    const a = path.join(ROOT, from), b = path.join(DATA, to);
    try { if (fs.existsSync(a) && !fs.existsSync(b)) { fs.mkdirSync(DATA, { recursive: true }); fs.renameSync(a, b); } } catch {}
  }
}

module.exports = {
  id, dir, file, json, company, data, listCompanies,
  /** True when the company has a live database; otherwise answers come only from its copy. */
  live: (company.sources || []).some((s) => s.kind === "sql_server"),
};
