// Tasks live in Voice to Tick, not in Vaani. These tools create, find and update them through Voice to
// Tick's own server, signed in as the Vaani user, so Voice to Tick's company rules and roles apply and its
// emails, reminders and escalations take over. Nothing about tasks is stored here.
//   VTT_URL   - the Voice to Tick server, e.g. http://localhost:8787
//   VTT_TOKEN - a Voice to Tick device token (Vaani signs in under Settings and passes it in)
import { createHash } from "node:crypto";
import { z } from "zod";
import { audited } from "./audit.js";
import { registerDemoBoard } from "./demo-board.js";

const URL_ = () => (process.env.VTT_URL || "").replace(/\/$/, "");
const TOKEN = () => process.env.VTT_TOKEN || "";
export const tasksConfigured = () => !!(URL_() && TOKEN());

// cfg lets the app call Voice to Tick with its own saved sign-in ({ url, token }); the tools use the environment.
async function vtt(path, opts = {}, cfg = { url: URL_(), token: TOKEN() }) {
  const r = await fetch(cfg.url.replace(/\/$/, "") + path, { ...opts, headers: { "content-type": "application/json", authorization: `Bearer ${cfg.token}`, ...(opts.headers || {}) }, signal: AbortSignal.timeout(20000) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  if (r.status === 401) throw new Error("Voice to Tick sign-in has expired. Sign in again under Settings.");
  if (r.status === 403) throw new Error(j?.error || j?.message || "Voice to Tick does not allow this for your role.");
  if (!r.ok) throw new Error(j?.error || j?.message || `Voice to Tick answered ${r.status}.`);
  return j;
}
/** Everything on the company board: people, tasks and their timeline. */
async function board(cfg) {
  const people = new Map(), tasks = new Map(), events = [];
  let since = 0;
  for (let i = 0; i < 50; i++) {
    const p = await vtt(`/v1/sync/pull?since=${since}&limit=1000`, {}, cfg);
    for (const c of p.changes || []) {
      const row = c.row || c.data || c; const type = c.type || c.kind || c.table;
      if (type === "person") row.deleted ? people.delete(row.id) : people.set(row.id, row);
      else if (type === "task") row.deleted ? tasks.delete(row.id) : tasks.set(row.id, row);
      else if (type === "event") events.push(row);
    }
    since = p.cursor ?? since;
    if (!p.more) break;
  }
  return { people, tasks, events };
}
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const lateDays = (t) => (t.due && t.status !== "done" ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(t.due)) / 86400000)) : 0);
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
/** A stable key for "the same request": saying it twice finds the first task instead of making a second. */
const keyFor = (...parts) => {
  const h = createHash("sha256").update(parts.map(norm).join("|")).digest("hex");
  return `vaani-${h.slice(0, 16)}:t:${parseInt(h.slice(16, 26), 16) % 1e12}`;
};
const personOut = (p) => ({ id: p.id, name: p.name, email: p.email || "", title: p.title || "", department: p.department || "" });
function taskOut(t, people, events) {
  const owner = t.ownerId ? people.get(t.ownerId)?.name : t.ownerName;
  return {
    id: t.id, title: t.title, owner: owner || "(nobody yet)", due: t.due || null, status: t.status, late_days: lateDays(t),
    owner_confirmed: t.confirm, last_reply: t.lastReply || "", detail: t.detail || "",
    notes: events.filter((e) => e.taskId === t.id).slice(-5).map((e) => ({ at: e.at, kind: e.kind, text: e.text })),
  };
}
/** The people on the board, for picking who to hand work to (used by Today's Assign button). */
export async function boardPeople(cfg) {
  const { people } = await board(cfg);
  return [...people.values()].map(personOut).sort((a, b) => a.name.localeCompare(b.name));
}
/**
 * One task straight from the app, with the app's saved sign-in. The key makes a repeat return the first task.
 * who: { id, label } of the Vaani person asking.
 */
export async function pushTask(cfg, who, { title, owner_id, due, detail }) {
  const { people } = await board(cfg);
  const owner = people.get(owner_id);
  if (!owner) throw new Error("That person is not on the Voice to Tick board any more.");
  const body = { ops: [{ op: "task", ref: "t:1", key: keyFor(who.id, title, owner_id, due), id: null, set: {
    title, ownerId: owner_id, due, status: "todo", priority: 2, source: "Vaani",
    detail: `${detail ? detail + "\n\n" : ""}Assigned from the Today screen in Vaani by ${who.label}.`,
  } }] };
  const r = await vtt("/v1/sync/push", { method: "POST", body: JSON.stringify(body) }, cfg);
  if (r.rejected?.length) throw new Error(`Voice to Tick refused the task: ${r.rejected[0].error}`);
  return { task_id: r.ids?.["t:1"], owner: owner.name, due };
}
const notReady = () => { throw new Error("Voice to Tick is not connected. Sign in to Voice to Tick under Vaani's Settings."); };

export function registerTasks(server, key) {
  if (process.env.VAANI_TASKS === "demo") return registerDemoBoard(server, key); // the demo board, with the made-up organisation
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (args) => { if (!tasksConfigured()) notReady(); return fn(args); }));

  tool("find_people", {
    title: "Find people in Voice to Tick",
    description: "Finds people on the Voice to Tick board by name, or by job title or department (e.g. 'data', 'master data', 'finance', 'sales'), to pick or suggest an owner for a task. If more than one person matches a name, ask the user which one before creating anything.",
    inputSchema: { name: z.string().min(1).describe("A name, or a job or department word, e.g. Ravi or master data") },
  }, async ({ name }) => {
    const { people } = await board();
    const n = norm(name);
    const matches = [...people.values()].filter((p) => norm(p.name).includes(n) || norm(p.email).startsWith(n) || norm(p.title).includes(n) || norm(p.department).includes(n));
    return { matches: matches.map(personOut), note: matches.length > 1 ? "More than one person matches: ask the user which one." : matches.length ? "" : "Nobody with that name is on the board." };
  });

  tool("create_task", {
    title: "Create a task in Voice to Tick",
    description: "Creates one task on the Voice to Tick board, owned by a person found with find_people, or with no owner yet when the user does not know who (it then waits on the board, marked as needing an owner). Voice to Tick emails the owner, reminds them and escalates. Saying the same request again returns the same task instead of a duplicate. Put branch, dealer and the numbers behind the request in detail.",
    inputSchema: {
      title: z.string().min(3).max(300), owner_id: z.string().uuid().optional().describe("The person's id from find_people. Leave it out when the user does not know who should do it: the task is then saved as needing an owner."),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Due date, e.g. 2026-11-27"),
      detail: z.string().max(3500).optional().describe("Context: branch, dealer, what to check, and the figures from Vaani with their date"),
      priority: z.number().int().min(1).max(3).optional().describe("1 high, 2 normal, 3 low"),
    },
  }, async ({ title, owner_id, due, detail, priority }) => {
    const { people } = await board();
    if (owner_id && !people.get(owner_id)) throw new Error("That person is not on the Voice to Tick board. Use find_people first.");
    const k = keyFor(key.id, title, owner_id || "unassigned", due);
    const owner = owner_id ? { ownerId: owner_id } : { ownerId: null, ownerName: "Needs an owner" };
    const body = { ops: [{ op: "task", ref: "t:1", key: k, id: null, set: {
      title, ...owner, due, status: "todo", priority: priority || 2, source: "Vaani",
      detail: `${detail ? detail + "\n\n" : ""}${owner_id ? "" : "No owner yet: whoever runs the board should pick one.\n"}Created by voice in Vaani for ${key.label}.`,
    } }] };
    const r = await vtt("/v1/sync/push", { method: "POST", body: JSON.stringify(body) });
    if (r.rejected?.length) throw new Error(`Voice to Tick refused the task: ${r.rejected[0].error}`);
    return owner_id
      ? { created: true, task_id: r.ids?.["t:1"], title, owner: people.get(owner_id).name, due, note: "Saved in Voice to Tick. It will email the owner to confirm the date." }
      : { created: true, task_id: r.ids?.["t:1"], title, owner: "Needs an owner", due, note: "Saved in Voice to Tick without an owner. It waits on the board until someone picks one; no emails go out until then." };
  });

  tool("find_tasks", {
    title: "Find tasks in Voice to Tick",
    description: "Lists tasks from the Voice to Tick board, optionally for one owner (name or id), by status, or containing some words. Shows due date, how late, whether the owner confirmed, their last reply and recent notes.",
    inputSchema: {
      owner: z.string().optional().describe("Owner name or id"), status: z.enum(["open", "todo", "doing", "blocked", "done", "any"]).default("open"),
      text: z.string().optional().describe("Words in the title or detail, e.g. a dealer code like G17"), limit: z.number().int().min(1).max(50).default(15),
    },
  }, async ({ owner, status, text, limit }) => {
    const { people, tasks, events } = await board();
    let list = [...tasks.values()];
    if (owner) { const o = norm(owner); list = list.filter((t) => t.ownerId === owner || norm(people.get(t.ownerId)?.name || t.ownerName).includes(o)); }
    if (status === "open") list = list.filter((t) => t.status !== "done"); else if (status !== "any") list = list.filter((t) => t.status === status);
    if (text) { const w = norm(text); list = list.filter((t) => norm(t.title + " " + (t.detail || "")).includes(w)); }
    list.sort((a, b) => lateDays(b) - lateDays(a) || String(a.due || "9").localeCompare(String(b.due || "9")));
    return { tasks: list.slice(0, limit).map((t) => taskOut(t, people, events)), total: list.length, as_of: new Date().toISOString() };
  });

  tool("add_task_note", {
    title: "Add a note to a task",
    description: "Adds a dated note to a task's timeline in Voice to Tick, e.g. a dealer callback or a ticket reference.",
    inputSchema: { task_id: z.string().uuid(), text: z.string().min(2).max(1000) },
  }, async ({ task_id, text }) => {
    // The same note said twice is kept once.
    const { events } = await board();
    if (events.some((e) => e.taskId === task_id && norm(e.text) === norm(`${text} (via Vaani)`))) return { added: true, task_id, note: "This note was already on the task." };
    const body = { ops: [{ op: "event", ref: "e:1", key: keyFor(key.id, "note", task_id, text).replace(":t:", ":e:"), taskId: task_id, taskRef: null, kind: "note", text: `${text} (via Vaani)`, at: new Date().toISOString() }] };
    const r = await vtt("/v1/sync/push", { method: "POST", body: JSON.stringify(body) });
    if (r.rejected?.length) throw new Error(`Voice to Tick refused the note: ${r.rejected[0].error}`);
    return { added: true, task_id };
  });

  tool("update_task", {
    title: "Update a task",
    description: "Changes a task's status (todo, doing, blocked, done) or due date in Voice to Tick.",
    inputSchema: { task_id: z.string().uuid(), status: z.enum(["todo", "doing", "blocked", "done"]).optional(), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() },
  }, async ({ task_id, status, due }) => {
    const set = {}; if (status) set.status = status; if (due) set.due = due;
    if (!Object.keys(set).length) throw new Error("Say what to change: the status or the due date.");
    // The same route the Voice to Tick desktop app uses to save a change, under the same role rules.
    const r = await vtt("/v1/sync/push", { method: "POST", body: JSON.stringify({ ops: [{ op: "task", ref: "t:1", id: task_id, set }] }) });
    if (r.rejected?.length) throw new Error(`Voice to Tick refused the change: ${r.rejected[0].error}`);
    return { updated: true, task_id, ...set };
  });
}
