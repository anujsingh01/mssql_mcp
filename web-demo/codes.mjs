#!/usr/bin/env node
// Demo codes. Each code works once and gives one timed session.
//   node web-demo/codes.mjs new 5 "Acme Ltd"   make 5 codes (the note says who they are for)
//   node web-demo/codes.mjs list               show every code and whether it was used
//   node web-demo/codes.mjs off | on           pause or resume the whole demo
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "state");
const FILE = path.join(STATE, "codes.json");
fs.mkdirSync(STATE, { recursive: true });
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
const [cmd, a, note] = process.argv.slice(2);

if (cmd === "new") {
  const codes = read(), made = [];
  const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I mix-ups
  for (let i = 0; i < Math.min(Number(a) || 1, 100); i++) {
    let c; do { c = "VD-" + Array.from(crypto.randomBytes(5), (b) => ABC[b % ABC.length]).join(""); } while (codes[c]);
    codes[c] = { created: new Date().toISOString(), used: null, note: note || "" }; made.push(c);
  }
  fs.writeFileSync(FILE, JSON.stringify(codes, null, 2));
  console.log(made.join("\n"));
} else if (cmd === "list") {
  for (const [c, v] of Object.entries(read())) console.log(`${c}  ${v.used ? "used " + v.used.slice(0, 16).replace("T", " ") : "unused"}  ${v.note}`);
} else if (cmd === "off") { fs.writeFileSync(path.join(STATE, "OFF"), ""); console.log("Demo paused."); }
else if (cmd === "on") { fs.rmSync(path.join(STATE, "OFF"), { force: true }); console.log("Demo running."); }
else console.log('Use: new <count> "<who for>" | list | off | on');
