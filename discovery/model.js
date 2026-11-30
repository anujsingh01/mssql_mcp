// How discovery talks to a model. The interview only needs: (system, user) -> text.
// warmClaude keeps one Claude Code session open while the instructions stay the same, so each spoken turn
// answers in a few seconds; provider() uses any brain/providers.js model (vLLM, Ollama) the same way.
import os from "node:os";
import readline from "node:readline";
import { spawn } from "node:child_process";

const BUILTINS = "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite,MultiEdit";

export function warmClaude({ claudePath = "claude", env = process.env, model = "sonnet", log = () => {} } = {}) {
  let proc = null, system = null, waiting = null, buf = "";
  const start = (sys) => {
    if (proc) { try { proc.kill("SIGTERM"); } catch {} }
    system = sys; buf = "";
    proc = spawn(claudePath, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--system-prompt", sys, "--model", model, "--effort", "low",
      "--disallowedTools", BUILTINS, "--strict-mcp-config", "--no-session-persistence"], { cwd: os.tmpdir(), env, stdio: ["pipe", "pipe", "pipe"] });
    proc.on("close", () => { proc = null; if (waiting) { waiting.reject(new Error("The model stopped.")); waiting = null; } });
    readline.createInterface({ input: proc.stdout }).on("line", (l) => {
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.type === "result" && waiting) { const w = waiting; waiting = null; clearTimeout(w.timer); m.is_error ? w.reject(new Error(String(m.result).slice(0, 200))) : w.resolve(String(m.result || "")); }
    });
    log("discovery model started");
  };
  const fn = ({ system: sys, user }) => new Promise((resolve, reject) => {
    if (!proc || sys !== system) start(sys);
    const timer = setTimeout(() => { if (waiting) { waiting = null; reject(new Error("The model took too long.")); try { proc.kill("SIGTERM"); } catch {} } }, 90000);
    waiting = { resolve, reject, timer };
    proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: user }] } }) + "\n");
  });
  fn.stop = () => { if (proc) try { proc.kill("SIGTERM"); } catch {} };
  return fn;
}

export function provider(p) {
  const fn = async ({ system, user }) => (await p.chat({ system, messages: [{ role: "user", content: user }], tools: [] })).text;
  fn.stop = () => {};
  return fn;
}
