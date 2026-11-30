// Prints one person's Today (what needs action, what to watch, what is going well) as JSON, from the morning copy.
// Usage: node scripts/today.js --key finance [--hide id1,id2]   (VAANI_COMPANY picks the company, as everywhere)
import { loadKey } from "../src/keys.js";
import { buildToday } from "../today/engine.js";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
try {
  const key = loadKey(arg("--key"));
  const hide = (arg("--hide") || "").split(",").filter(Boolean);
  process.stdout.write(JSON.stringify(buildToday(key, { hide })));
} catch (e) { process.stdout.write(JSON.stringify({ error: e.message })); process.exitCode = 1; }
