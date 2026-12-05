// Drives the running Vaani window through its debug port (open -n ~/Applications/Vaani.app --args --remote-debugging-port=9333):
//   node eval/live/cdp.mjs '<js expression>'   (awaits promises, prints the result)
const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
const ws = new WebSocket(list.find((p) => p.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const waiting = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const r = await send("Runtime.evaluate", { expression: process.argv[2], awaitPromise: true, returnByValue: true });
console.log(r.result?.exceptionDetails ? "ERROR " + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text) : typeof r.result?.result?.value === "string" ? r.result.result.value : JSON.stringify(r.result?.result?.value, null, 1));
ws.close();
