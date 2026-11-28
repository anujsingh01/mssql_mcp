// Which company's pack this process serves (companies/<id>/). One process serves one company for now;
// phase P1 adds the company register so one installation can serve many, each kept apart.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const id = process.env.VAANI_COMPANY || "ttk-prestige";
if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Company id "${id}" may use only lowercase letters, digits and hyphens.`);
const dir = path.join(ROOT, "companies", id);
if (!fs.existsSync(path.join(dir, "company.json"))) throw new Error(`No company pack for "${id}" (looked in ${dir}).`);

const file = (...parts) => path.join(dir, ...parts);
const json = (...parts) => JSON.parse(fs.readFileSync(file(...parts), "utf8"));

module.exports = { id, dir, file, json, company: json("company.json") };
