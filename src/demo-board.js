// The demo task board: the same task tools as Voice to Tick (find_people, create_task, find_tasks, add_task_note,
// update_task) plus check_late_tasks, kept in a local file with the made-up organisation (org-demo.json), so meetings
// and follow-ups can be tried end to end without touching the real Voice to Tick board. Switched on with
// VAANI_TASKS=demo. When a task is done, the person who assigned it is emailed (demo inbox only, demo-mail.js);
// late tasks remind the owner, then the assigner, then the department head.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { audited } from "./audit.js";
import pack from "./company.cjs";
import { loadOrg, personOf, personForKey, publicPerson, findOrgPeople, chain, suggestOwner } from "./org.js";
import { sendDemoMail } from "./demo-mail.js";

const FILE = () => process.env.VAANI_DEMO_BOARD_FILE || pack.data("demo-board.json");
const read = () => { try { return JSON.parse(fs.readFileSync(FILE(), "utf8")); } catch { return { next: 1001, tasks: [], outbox: [] }; } };
const write = (b) => { const tmp = `${FILE()}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(b, null, 1)); fs.renameSync(tmp, FILE()); };
// Changes are made one at a time: the brain often creates several tasks at once, and the late check runs in its own
// process, so each change reads, edits and saves the board while holding a lock (a folder next to the file).
let queue = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function lockFile() {
  const dir = `${FILE()}.lock`;
  for (let i = 0; i < 100; i++) {
    try { fs.mkdirSync(dir); return () => fs.rmSync(dir, { recursive: true, force: true }); }
    catch { try { if (Date.now() - fs.statSync(dir).mtimeMs > 30000) fs.rmSync(dir, { recursive: true, force: true }); } catch {} await sleep(50); }
  }
  throw new Error("The demo board is busy. Try again in a moment.");
}
/** Runs fn(board) with the board locked; saves it afterwards unless fn returns { save: false }. */
function withBoard(fn) {
  const run = queue.then(async () => {
    const unlock = await lockFile();
    try { const b = read(), out = await fn(b); if (!out || out.save !== false) write(b); return out?.value ?? out; } finally { unlock(); }
  });
  queue = run.catch(() => {});
  return run;
}
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const keyFor = (...p) => createHash("sha256").update(p.map(norm).join("|")).digest("hex").slice(0, 16);
const fmt = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const who = (p) => (p ? `${p.name} <${p.email || p.id + "@demo.example"}>` : "the assigner");
const out = (t, asOf = today()) => ({ id: t.id, title: t.title, owner: personOf(t.owner_id)?.name, owner_title: personOf(t.owner_id)?.title, assigned_by: t.assigned_by_name,
  due: t.due, status: t.status, late_days: t.status !== "done" && t.due ? Math.max(0, days(t.due, asOf)) : 0, notes: t.notes.slice(-3).map((n) => `${n.at.slice(0, 10)} ${n.text}`), done_at: t.done_at || null });
async function mail(b, entry) { const r = await sendDemoMail(entry); b.outbox.push({ at: new Date().toISOString(), subject: entry.subject, meant_for: entry.meantFor, sent: r.sent, error: r.error || null }); return r; }

export function registerDemoBoard(server, key) {
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (args) => { if (!loadOrg()) throw new Error("No organisation is set up for the demo board."); return fn(args); }));
  const me = () => personForKey(key.id);

  tool("find_people", {
    title: "Find people (demo organisation)",
    description: "Finds people in the company's organisation by name, job title, department, branch, region or what they handle. DEMO: the people are made up. To choose who should do a piece of work, use suggest_owner instead.",
    inputSchema: { name: z.string().min(1).describe("A name, or a job, department, branch or topic word") },
  }, async ({ name }) => {
    const m = findOrgPeople(name);
    return { matches: m.map(publicPerson), note: m.length > 1 ? "More than one person matches: ask the user which one." : m.length ? "" : "Nobody matches that name." };
  });

  tool("create_task", {
    title: "Create a task on the demo board",
    description: "Creates a task on the DEMO task board (not the real Voice to Tick) for a person from suggest_owner or find_people (their id). Only after the user has confirmed the owner. Saying the same request again returns the same task. Put the branch, figures and what to check in detail; assigned_by_id is who asked for it (default: the signed-in person).",
    inputSchema: {
      title: z.string().min(3).max(300), owner_id: z.string().describe("The person's id from suggest_owner or find_people"),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), detail: z.string().max(3500).optional(), priority: z.number().int().min(1).max(3).optional(),
      assigned_by_id: z.string().optional().describe("Id of the person asking for the work, when it is not the signed-in person (for example in a meeting)"),
      source: z.enum(["voice", "meeting", "today"]).default("voice"),
    },
  }, async ({ title, owner_id, due, detail, priority, assigned_by_id, source = "voice" }) => {
    const owner = personOf(owner_id); if (!owner) throw new Error("That person is not in the organisation. Use suggest_owner or find_people first.");
    const by = personOf(assigned_by_id) || me();
    return withBoard((b) => {
    const k = keyFor(title, owner_id, due);
    const same = b.tasks.find((t) => t.key === k && t.status !== "done");
    if (same) return { save: false, value: { created: false, already: true, task: out(same), note: "This task already exists; nothing new was created." } };
    const t = { id: `T-${b.next++}`, key: k, title, owner_id, assigned_by_id: by?.id || null, assigned_by_name: by?.name || key.label, due, status: "todo", priority: priority || 2,
      detail: detail || "", source, created_at: new Date().toISOString(), notes: [], reminders: [] };
    b.tasks.push(t);
    return { value: { created: true, task: out(t), owner: publicPerson(owner), note: `DEMO board: task ${t.id} for ${owner.name}, due ${fmt(due)}. The real Voice to Tick board was not touched.` } };
    });
  });

  tool("find_tasks", {
    title: "Find tasks on the demo board",
    description: "Lists tasks on the DEMO board, optionally for one owner or assigner (name or id), by status, or containing some words. Shows due date, days late and recent notes.",
    inputSchema: { owner: z.string().optional(), assigned_by: z.string().optional(), status: z.enum(["open", "todo", "doing", "blocked", "done", "any"]).default("open"), text: z.string().optional(), limit: z.number().int().min(1).max(50).default(15) },
  }, async ({ owner, assigned_by, status = "open", text, limit = 15 }) => {
    let list = read().tasks;
    const match = (id, q) => { const p = personOf(id); return id === q || norm(p?.name).includes(norm(q)) || norm(p?.title).includes(norm(q)); };
    if (owner) list = list.filter((t) => match(t.owner_id, owner));
    if (assigned_by) list = list.filter((t) => match(t.assigned_by_id, assigned_by));
    if (status === "open") list = list.filter((t) => t.status !== "done"); else if (status !== "any") list = list.filter((t) => t.status === status);
    if (text) { const w = norm(text).split(" ").filter((x) => x.length > 2); list = list.filter((t) => w.every((x) => norm(t.title + " " + t.detail).includes(x))); }
    const o = list.map((t) => out(t)).sort((a, b) => b.late_days - a.late_days || String(a.due).localeCompare(String(b.due)));
    return { tasks: o.slice(0, limit), total: o.length, board: "DEMO" };
  });

  tool("add_task_note", {
    title: "Add a note to a demo task",
    description: "Adds a dated note to a task on the DEMO board.",
    inputSchema: { task_id: z.string(), text: z.string().min(2).max(1000) },
  }, async ({ task_id, text }) => {
    return withBoard((b) => {
      const t = b.tasks.find((x) => x.id === task_id); if (!t) throw new Error(`No task ${task_id} on the demo board.`);
      if (!t.notes.some((n) => norm(n.text) === norm(text))) t.notes.push({ at: new Date().toISOString(), text, by: me()?.name || key.label });
      return { value: { added: true, task: out(t) } };
    });
  });

  tool("update_task", {
    title: "Update a demo task (status, due date, note)",
    description: "Changes a DEMO task's status (todo, doing, blocked, done) or due date, with an optional note. Marking it done emails the person who assigned it a short summary (in the demo the email goes to the demo inbox).",
    inputSchema: { task_id: z.string(), status: z.enum(["todo", "doing", "blocked", "done"]).optional(), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().max(1000).optional() },
  }, async ({ task_id, status, due, note }) => {
    if (!status && !due && !note) throw new Error("Say what to change: the status, the due date or a note.");
    return withBoard(async (b) => {
    const t = b.tasks.find((x) => x.id === task_id); if (!t) throw new Error(`No task ${task_id} on the demo board.`);
    if (note) t.notes.push({ at: new Date().toISOString(), text: note, by: me()?.name || key.label });
    if (due) t.due = due;
    let email = null;
    if (status && status !== t.status) {
      t.status = status;
      if (status === "done") {
        t.done_at = new Date().toISOString();
        const owner = personOf(t.owner_id), by = personOf(t.assigned_by_id);
        email = await mail(b, { subject: `Done: ${t.title}`, meantFor: who(by), lines: [`Hello ${by?.name?.split(" ")[0] || "there"},`,
          `${owner?.name} (${owner?.title}) has finished the task you assigned on ${fmt(t.created_at.slice(0, 10))}: “${t.title}”.`,
          ...(note || t.notes.length ? [`Their note: ${note || t.notes.at(-1).text}`] : []), `Task ${t.id}, due ${fmt(t.due)}, done ${fmt(today())}.`, "— Vaani"] });
      }
    }
    return { value: { updated: true, task: out(t), ...(email ? { email: { sent: email.sent, to: email.to, meant_for: who(personOf(t.assigned_by_id)), error: email.error || null } } : {}) } };
    });
  });

  tool("check_late_tasks", {
    title: "Check late tasks and send reminders (demo)",
    description: "Looks for open DEMO tasks past their due date and follows the company's escalation: on the due day remind the owner, after 2 days late tell the person who assigned it, after 5 days tell the department head. Each reminder is sent once (demo inbox). as_of pretends today is another date, to show what would happen later.",
    inputSchema: { as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Pretend today is this date (for demos)") },
  }, async ({ as_of }) => lateCheck(as_of));
}

/** Open tasks past their due date that concern this Vaani sign-in: owned or assigned by its person, or owned by
 *  someone who reports to them. For the heads-up at the start of a conversation. Read only. */
export function lateFor(keyId, asOf = today()) {
  const me = personForKey(keyId); if (!me || !loadOrg()) return [];
  return read().tasks.filter((t) => t.status !== "done" && t.due && t.due < asOf && (t.owner_id === me.id || t.assigned_by_id === me.id || chain(t.owner_id).some((p) => p.id === me.id)))
    .map((t) => ({ id: t.id, title: t.title, owner: personOf(t.owner_id)?.name, late_days: days(t.due, asOf), mine: t.owner_id === me.id }))
    .sort((a, b) => b.late_days - a.late_days);
}

/** Late tasks: remind the owner on the due day, tell the assigner and then the department head (each once). Also
 *  run by scripts/late-check.js every few hours while Vaani is open. */
export function lateCheck(as_of) {
  return withBoard(async (b) => {
  const o = loadOrg(), e = o.escalation || {}, asOf = as_of || today(), done = [];
  for (const t of b.tasks.filter((x) => x.status !== "done" && x.due && x.due <= asOf)) {
    const late = days(t.due, asOf), owner = personOf(t.owner_id), by = personOf(t.assigned_by_id), head = chain(t.owner_id).find((p) => p.level === 2);
    const stages = [["owner", e.remind_owner_on_due_day !== false && late >= 0, owner], ["assigner", late >= (e.tell_assigner_after_days_late ?? 2), by], ["head", late >= (e.tell_head_after_days_late ?? 5), head]];
    for (const [stage, due_, person] of stages) {
      if (!due_ || !person || t.reminders.some((r) => r.stage === stage)) continue;
      const lines = stage === "owner"
        ? [`Hello ${owner.name.split(" ")[0]},`, `A reminder: “${t.title}” was due ${fmt(t.due)}${late ? ` (${late} day${late > 1 ? "s" : ""} ago)` : " (today)"}. Assigned by ${t.assigned_by_name}.`, "Reply to Vaani when it is done, or say what is holding it up.", "— Vaani"]
        : [`Hello ${person.name.split(" ")[0]},`, `“${t.title}”, owned by ${owner.name} (${owner.title}), is ${late} days late (due ${fmt(t.due)}).`, ...(t.notes.length ? [`Last note: ${t.notes.at(-1).text}`] : ["There is no update on it yet."]), "— Vaani"];
      const r = await mail(b, { subject: `${stage === "owner" ? "Reminder" : "Late task"}: ${t.title}`, meantFor: who(person), lines });
      t.reminders.push({ at: new Date().toISOString(), as_of: asOf, stage, to: person.id, sent: r.sent });
      done.push({ task: t.id, title: t.title, late_days: late, told: `${person.name} (${stage === "owner" ? "owner" : stage === "assigner" ? "who assigned it" : "department head"})`, sent: r.sent, error: r.error || null });
    }
  }
  return { value: { as_of: asOf, reminders: done, note: done.length ? "" : "Nothing new to remind: every late task has had its reminders for now." } };
  });
}

/** Organisation tools, for every key: the org chart and who should do a piece of work. */
export function registerOrg(server, key) {
  if (!loadOrg()) return;
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (args) => fn(args)));
  tool("org_chart", {
    title: "Organisation chart",
    description: "The company's departments and people: who reports to whom, which branches, regions or channels they cover, and what they handle. One department or all. (In the demo the people are made up.)",
    inputSchema: { department: z.string().optional().describe("sales, finance, service, supply, marketing or it; leave out for all") },
  }, async ({ department }) => ({ demo: !!loadOrg().demo, people: (await import("./org.js")).orgLines(department) }));
  tool("suggest_owner", {
    title: "Who should do this?",
    description: "Proposes who should do a piece of work, from the organisation: the department (and why), up to three people ranked with reasons, and the escalation chain. Give the task in plain words, plus the branch, region or channel if known. Then ask the user to confirm the first person before creating any task; if 'sure' is false, ask which of the first two.",
    inputSchema: { task: z.string().min(3), branch: z.string().optional(), region: z.string().optional(), channel: z.string().optional(), department: z.string().optional() },
  }, async (a) => ({ demo: !!loadOrg().demo, ...suggestOwner(a) }));
}
