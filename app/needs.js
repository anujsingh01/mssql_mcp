// Needs you: the questions Voice to Tick's agents (Dispatcher, Chaser, Reader) ask the signed-in person about
// the tasks they gave, read and answered through Voice to Tick's server with the same sign-in Vaani uses for
// tasks. Plain Node with no Electron, so the tests run it against a stand-in server. Nothing is kept on this Mac.
//   list(auth)               -> { connected, items, error?, available? }   auth = { url, token }, or null when not signed in
//   answer(auth, id, option) -> { ok: true, said } or { ok: false, error }
//   accountUrl(url)          -> the Voice to Tick page where a person connects their Outlook or Gmail, or null
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_CONNECTED = "Voice to Tick is not connected. Sign in to Voice to Tick under Vaani's Settings.";
// Only answers the person was shown, to questions they were shown, are ever sent (from the last list).
const shown = new Map();

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** The saved server address, if it is a plain http(s) address: no user name, password, query or fragment. */
function base(url) {
  try {
    const u = new URL(String(url || ""));
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) return null;
    return u.href.replace(/\/+$/, "");
  } catch { return null; }
}

async function call(auth, path, { timeout = 15000, ...opts } = {}) {
  const root = base(auth.url);
  if (!root) return { status: 0, error: "The Voice to Tick address saved in Settings is not valid. Sign in again there." };
  let r, body = null;
  try {
    // The token goes to the server the person signed in to and nowhere else, so redirects are refused.
    r = await fetch(root + path, { ...opts, redirect: "error", signal: AbortSignal.timeout(timeout),
      headers: { accept: "application/json", authorization: `Bearer ${auth.token}`, ...(opts.body ? { "content-type": "application/json" } : {}) } });
    const raw = await r.text();
    if (raw.length <= 2_000_000) try { body = JSON.parse(raw); } catch {}
  } catch { return { status: 0, error: "Could not reach Voice to Tick. Check the connection; Vaani tries again in a few minutes." }; }
  return { status: r.status, ok: r.ok, body };
}
function trouble(res) {
  if (res.status === 0) return res.error;
  if (res.status === 401) return "Your Voice to Tick sign-in has expired. Sign in again under Settings.";
  if (res.status === 429) return "That was a lot of answers in one minute. Wait a moment and try again.";
  if (res.status >= 500) return "Voice to Tick had a problem just now. Try again in a minute.";
  return text(res.body?.error, 300) || `Voice to Tick answered ${res.status}.`;
}
/** One question as Voice to Tick sent it, checked and trimmed; anything malformed is left out. */
function item(d) {
  if (!d || typeof d !== "object" || !UUID.test(String(d.id))) return null;
  const keys = new Set(), options = [];
  for (const o of Array.isArray(d.options) ? d.options : []) {
    const key = text(o?.key, 80), label = text(o?.label, 80);
    if (key && label && !keys.has(key) && options.length < 8) { keys.add(key); options.push({ key, label }); }
  }
  const question = text(d.question, 600);
  if (!question || !options.length) return null;
  return { id: String(d.id), kind: text(d.kind, 20) || "other", agent: text(d.agentName, 40), taskId: UUID.test(String(d.taskId)) ? String(d.taskId) : null,
    taskTitle: text(d.taskTitle, 300), question, detail: text(d.detail, 1000), options, forName: text(d.forName, 120), createdAt: text(d.createdAt, 40) };
}

async function list(auth) {
  if (!auth?.url || !auth?.token) { shown.clear(); return { connected: false, items: [] }; }
  const res = await call(auth, "/v1/decisions");
  // An older Voice to Tick has no questions for apps (404) or keeps them to its console (403): show nothing.
  if (res.status === 404 || res.status === 403) { shown.clear(); return { connected: true, available: false, items: [], problem: `questions not offered to Vaani (${res.status})` }; }
  if (!res.ok) return { connected: true, items: [], error: trouble(res), problem: `list failed (${res.status})` };
  if (!Array.isArray(res.body?.decisions)) return { connected: true, items: [], error: "Voice to Tick sent an answer Vaani does not understand.", problem: "list body not understood" };
  const items = res.body.decisions.slice(0, 100).map(item).filter(Boolean);
  // Mailbox reminders first: until a mailbox is connected, nobody is emailed about the tasks at all.
  items.sort((a, b) => (b.kind === "mailbox") - (a.kind === "mailbox"));
  shown.clear();
  for (const i of items) shown.set(i.id, new Set(i.options.map((o) => o.key)));
  return { connected: true, items };
}

async function answer(auth, id, option) {
  if (!auth?.url || !auth?.token) return { ok: false, error: NOT_CONNECTED };
  id = String(id || ""); option = String(option || "");
  if (!UUID.test(id) || !shown.get(id)?.has(option)) return { ok: false, error: "That question has changed. Look at the list again." };
  const res = await call(auth, `/v1/decisions/${id}`, { method: "POST", body: JSON.stringify({ option }), timeout: 20000 });
  if (!res.ok) {
    if (res.status === 404) shown.delete(id);
    // Voice to Tick may have saved it before the line dropped; answering again is safe ("That was already answered").
    return { ok: false, status: res.status, error: res.status === 0 ? "Could not reach Voice to Tick, so it may not have been saved. Look at the list again." : trouble(res) };
  }
  shown.delete(id);
  return { ok: true, status: res.status, said: text(res.body?.said, 500) || "Done." };
}

const accountUrl = (url) => { const root = base(url); return root ? `${root}/account` : null; };
const forget = () => shown.clear();

module.exports = { list, answer, accountUrl, forget };
