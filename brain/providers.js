// The model interface: one shape for every model. Vaani's controller (agent.js) only ever calls
// provider.chat({ system, messages, tools }) and gets back { text, toolCalls }. Swapping Claude for a
// private model is a change of provider, not of the application.
//
//   openai-compatible : Ollama, vLLM, LM Studio, llama.cpp server, Azure/AWS private endpoints
//   anthropic         : Claude through the Anthropic API (needs ANTHROPIC_API_KEY)
//
// Tool requests come back either natively (models trained for tools) or through a plain JSON protocol
// for models without tool support, so even small in-house models can drive the same tools.

const toOpenAiTools = (tools) => tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));

/** The JSON protocol for models without native tools: they reply with one JSON object per turn. */
export function protocolPrompt(tools) {
  const list = tools.map((t) => `- ${t.name}: ${t.description}\n  arguments (JSON Schema): ${JSON.stringify(t.inputSchema?.properties || {})}`).join("\n");
  return `You can use these tools. To use one, reply with ONLY this JSON and nothing else:
{"tool": "<tool name>", "arguments": { ... }}
You will then receive the tool result and can use another tool or give the final answer.
When you have the final answer, reply with ONLY the answer JSON described above (the one starting with "say").
Tools:
${list}`;
}
function parseProtocol(text) {
  const t = String(text || "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const j = JSON.parse(t.slice(a, b + 1)); return j && typeof j.tool === "string" ? j : null; } catch { return null; }
}

export function openAiCompatible({ baseUrl = "http://127.0.0.1:11434/v1", model, apiKey = "local", nativeTools = true, temperature = 0.2, timeoutMs = 180000, extraBody = {} } = {}) {
  return {
    name: `openai-compatible:${model}`, model, nativeTools,
    async chat({ system, messages, tools }) {
      const sys = nativeTools ? system : `${system}\n\n${protocolPrompt(tools)}`;
      const msgs = [{ role: "system", content: sys }];
      for (const m of messages) {
        if (m.role === "tool") msgs.push(nativeTools ? { role: "tool", tool_call_id: m.toolCallId, content: m.content } : { role: "user", content: `Tool result for ${m.name}:\n${m.content}` });
        else if (m.role === "assistant" && m.toolCalls?.length) msgs.push(nativeTools
          ? { role: "assistant", content: m.content || "", tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
          : { role: "assistant", content: JSON.stringify({ tool: m.toolCalls[0].name, arguments: m.toolCalls[0].args }) });
        else msgs.push({ role: m.role, content: m.content });
      }
      const body = { model, messages: msgs, temperature, ...extraBody, ...(nativeTools && tools.length ? { tools: toOpenAiTools(tools) } : {}) };
      const r = await fetch(`${baseUrl}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error?.message || `Model server answered ${r.status}`);
      const msg = j.choices?.[0]?.message || {};
      let toolCalls = (msg.tool_calls || []).map((c, i) => ({ id: c.id || `call_${i}`, name: c.function?.name, args: safeJson(c.function?.arguments) }));
      let text = msg.content || "";
      if (!nativeTools) { const p = parseProtocol(text); if (p) { toolCalls = [{ id: `call_${Date.now()}`, name: p.tool, args: p.arguments || {} }]; text = ""; } }
      return { text, toolCalls, usage: j.usage || null };
    },
  };
}

export function anthropic({ model = "claude-sonnet-5-5", apiKey = process.env.ANTHROPIC_API_KEY, timeoutMs = 180000 } = {}) {
  return {
    name: `anthropic:${model}`, model, nativeTools: true,
    async chat({ system, messages, tools }) {
      if (!apiKey) throw new Error("No ANTHROPIC_API_KEY set.");
      const msgs = [];
      for (const m of messages) {
        if (m.role === "tool") msgs.push({ role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }] });
        else if (m.role === "assistant" && m.toolCalls?.length) msgs.push({ role: "assistant", content: [...(m.content ? [{ type: "text", text: m.content }] : []), ...m.toolCalls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args }))] });
        else msgs.push({ role: m.role, content: m.content });
      }
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 2000, system, messages: msgs, tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) }), signal: AbortSignal.timeout(timeoutMs) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error?.message || `Anthropic answered ${r.status}`);
      const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
      const toolCalls = (j.content || []).filter((c) => c.type === "tool_use").map((c) => ({ id: c.id, name: c.name, args: c.input }));
      return { text, toolCalls, usage: j.usage || null };
    },
  };
}
function safeJson(s) { if (s && typeof s === "object") return s; try { return JSON.parse(s || "{}"); } catch { return {}; } }
