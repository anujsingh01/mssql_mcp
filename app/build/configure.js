// Records where node, claude and the key server live on this Mac, so the packaged app can find them.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const which = (c) => execSync(`/bin/zsh -lc 'command -v ${c}'`, { encoding: "utf8" }).trim();
const cfg = {
  node: process.execPath,
  claude: which("claude"),
  server: path.resolve(appDir, "../src/server.js"),
  uv: which("uv"),
  model: "sonnet",
};
for (const [k, v] of Object.entries(cfg)) if (k !== "model" && !fs.existsSync(v)) throw new Error(`${k} not found at ${v}`);
fs.writeFileSync(path.join(appDir, "vaani.config.json"), JSON.stringify(cfg, null, 2) + "\n");
console.log(cfg);
