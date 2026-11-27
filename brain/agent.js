// Vaani's own controller. It owns the conversation memory, the rules and the tool loop; the model is
// a replaceable part behind providers.js. Tools come from Vaani's key server over MCP, so permissions
// are still enforced by code on the server, never by the model.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function createAgent({ keyId, provider, system, allowedTools = null, env = {}, maxRounds = 6, node = process.execPath }) {
  const client = new Client({ name: "vaani-controller", version: "1" });
  await client.connect(new StdioClientTransport({ command: node, args: [path.join(root, "src/server.js")], env: { ...process.env, ...env, MSSQL_KEY: keyId } }));
  const tools = (await client.listTools()).tools.filter((t) => !allowedTools || allowedTools.includes(t.name))
    .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  const history = []; // Vaani's memory of the conversation, kept here, not by the model provider

  // onStep gets every step (thinking, tool call, tool result, answer) for live watching; onProgress keeps Vaani's short labels.
  async function ask(question, { onProgress = () => {}, onStep = () => {} } = {}) {
    const t0 = Date.now(), trace = [];
    const messages = [...history.slice(-12), { role: "user", content: question }];
    let final = "", rounds = 0, error = null;
    try {
      while (rounds++ < maxRounds) {
        onStep({ type: "thinking", round: rounds });
        const t1 = Date.now();
        const out = await provider.chat({ system, messages, tools });
        onStep({ type: "thought", ms: Date.now() - t1, text: out.text, toolCalls: out.toolCalls });
        if (!out.toolCalls.length) { final = out.text; break; }
        messages.push({ role: "assistant", content: out.text, toolCalls: out.toolCalls });
        for (const call of out.toolCalls) {
          onProgress({ stage: "fetch", tool: call.name });
          onStep({ type: "tool", name: call.name, args: call.args });
          const t2 = Date.now();
          const known = tools.find((t) => t.name === call.name);
          let content;
          if (!known) content = JSON.stringify({ error: `No tool called ${call.name}.` });
          else {
            const r = await client.callTool({ name: call.name, arguments: call.args || {} }, undefined, { timeout: 300000 });
            content = r.content?.[0]?.text ?? "";
          }
          // The receipt (which rules and data date were used) is kept whole even when the result is trimmed.
          let receipt = null; try { const j = JSON.parse(content); receipt = j.receipt || (j.blocked ? { tool: "key_check", your_key_hid: j.reason } : null); } catch {}
          trace.push({ name: call.name, args: call.args, result: content.slice(0, 6000), receipt });
          onStep({ type: "result", name: call.name, ms: Date.now() - t2, known: !!known, content });
          messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: content.slice(0, 12000) });
        }
      }
      if (!final && rounds > maxRounds) error = "Too many tool rounds without an answer.";
    } catch (e) { error = e.message; }
    history.push({ role: "user", content: question }, { role: "assistant", content: final || "(no answer)" });
    return { text: final, trace, ms: Date.now() - t0, rounds, error, provider: provider.name };
  }
  return { ask, tools, close: () => client.close() };
}
