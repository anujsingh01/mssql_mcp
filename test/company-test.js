// The company pack: TTK's setup loads from companies/ttk-prestige, and a missing or malformed company is refused.
// Usage: node test/company-test.js
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const pack = require("../src/company.cjs");
check("Default company is TTK Prestige", pack.id === "ttk-prestige" && pack.company.name === "TTK Prestige");
for (const f of ["business-context.md", "keys.json", "app.json", "departments", "policies-seed.json", "fixtures/projects.json", "fixtures/finance-service.json", "tests/cases.json"])
  check(`Pack holds ${f}`, fs.existsSync(pack.file(f)));
const app = pack.json("app.json"), keys = pack.json("keys.json");
check("Every sign-in person points at a key that exists", Object.values(app.people).every((p) => keys[p.key]), `${Object.keys(app.people).length} people`);
check("Every person has suggested questions and a morning brief", Object.keys(app.people).every((id) => app.suggest[id]?.length && app.brief[id]));
const run = (env) => { try { execFileSync(process.execPath, ["-e", "require('./src/company.cjs')"], { env: { ...process.env, ...env }, stdio: "pipe" }); return ""; } catch (e) { return String(e.stderr); } };
check("An unknown company is refused", /No company pack for "nobody"/.test(run({ VAANI_COMPANY: "nobody" })));
check("A company id with path tricks is refused", /may use only/.test(run({ VAANI_COMPANY: "../config" })));
check("No secrets in the pack (no passwords or connection strings)", !JSON.stringify(pack.company).match(/password|pwd=|user id=/i));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
