// The planner: the only part a model plays in a case. It sees the case goal, the evidence it may see and the
// actions its department may propose, and suggests one of: propose an action, defer (wait), or escalate.
// The runtime validates the reply and the rules decide what happens. Works with Claude or any vLLM/Ollama model.
import os from "node:os";
import { spawn } from "node:child_process";
import pack from "../src/company.cjs";

const DESCRIBE = {
  schedule_recheck: "check this case again later (internal)",
  create_internal_task: "create a task for a colleague in Voice to Tick (internal)",
  send_payment_reminder: "send the dealer a payment reminder; arguments.message is the exact text",
  put_on_credit_hold: "stop new orders from this dealer until paid",
  write_off_balance: "write off the unpaid balance",
  change_credit_limit: "change the dealer's credit limit",
  report_dispute_status: "tell the asking department the dispute status",
  close_ticket: "close the service ticket",
};

export function plannerPrompt(charter, c, history, today, company = pack.company.name) {
  const system = `You are the ${charter.name} department agent at ${company}. Goal: ${charter.goal}
You only suggest the next step. The company's rules decide whether it happens, and a named manager approves anything that reaches a customer or dealer.
Reply with ONLY one JSON object:
{"decision": "propose" | "defer" | "escalate", "action": "<one permitted action, only when proposing>", "arguments": {...}, "reason": "<one plain sentence>"}
For defer, put in arguments: {"wait_for": "dispute" | "dealer" | "recheck", "hours": <number>}.
Permitted actions:
${charter.proposed_actions.map((a) => `- ${a}: ${DESCRIBE[a] || a}`).join("\n")}
Never chase a dealer while a delivery or product dispute is open. Never propose writing off money. Use only the evidence given; if something needed is missing, defer or escalate.`;
  const user = `Today: ${today}
Case ${c.id} (${c.branch} branch), status ${c.status}. Owner: ${c.owner_role}.
Evidence (from the systems, with read times):
${JSON.stringify(c.evidence, null, 1)}
Recent history:
${history.slice(-6).map((h) => `- ${h.at} ${h.actor}: ${h.what}${h.detail ? " " + JSON.stringify(h.detail) : ""}`).join("\n")}
What is the next step?`;
  return { system, user };
}

const BUILTINS = "Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,NotebookEdit,TodoWrite,MultiEdit";

/** kind "claude" runs Claude Code; kind "provider" uses a brain/providers.js provider (vLLM, Ollama). */
export function createPlanner({ kind = "claude", claudePath = "claude", env = process.env, model = "sonnet", provider = null } = {}) {
  return {
    name: kind === "claude" ? `Claude (${model})` : provider.name,
    async plan(charter, c, history, today) {
      const { system, user } = plannerPrompt(charter, c, history, today), t0 = Date.now();
      if (kind === "provider") {
        try { const out = await provider.chat({ system, messages: [{ role: "user", content: user }], tools: [] }); return { raw: out.text, ms: Date.now() - t0 }; }
        catch (e) { return { raw: null, ms: Date.now() - t0, error: e.message }; }
      }
      return new Promise((resolve) => {
        const p = spawn(claudePath, ["-p", user, "--system-prompt", system, "--model", model, "--effort", "low", "--output-format", "json",
          "--disallowedTools", BUILTINS, "--strict-mcp-config", "--no-session-persistence"], { cwd: os.tmpdir(), env, stdio: ["ignore", "pipe", "pipe"] });
        let out = "", err = "";
        p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => p.kill("SIGTERM"), 120000);
        p.on("close", () => {
          clearTimeout(timer);
          try { const j = JSON.parse(out); resolve(j.is_error ? { raw: null, ms: Date.now() - t0, error: String(j.result).slice(0, 200) } : { raw: j.result, ms: Date.now() - t0 }); }
          catch { resolve({ raw: null, ms: Date.now() - t0, error: (err || out || "No reply from Claude").slice(0, 200) }); }
        });
      });
    },
  };
}
