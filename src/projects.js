// Projects: a clearly labelled STAND-IN (made-up data) until Voice to Tick has projects.
// The seed is the company pack's fixtures/projects.json; writes go to data/projects-state.json so the seed never changes.
// Every answer says FIXTURE. To use a real project system, replace the adapter below (read, write, find)
// with calls to that system; the tools, checks and receipts stay the same.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { audited, Blocked } from "./audit.js";
import pack from "./company.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEED = pack.file("fixtures/projects.json");
const STATE = process.env.VAANI_PROJECTS_STATE || path.join(root, "data/projects-state.json");
const LABEL = "FIXTURE: made-up project data, a stand-in until Voice to Tick has projects.";

// ---------- the adapter (swap this for the real project system) ----------
const adapter = {
  read() {
    if (!fs.existsSync(STATE)) { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(SEED, "utf8")), writes: [] }, null, 2)); }
    return JSON.parse(fs.readFileSync(STATE, "utf8"));
  },
  write(state) { fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); },
};

const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const canRead = (p, key) => key.role === "owner" || p.readers.includes(key.id);
const canWrite = (p, key) => key.role === "owner" || p.writers.includes(key.id);
function findProject(state, name, key, need = "read") {
  const n = norm(name);
  const all = state.projects.filter((p) => norm(p.name).includes(n) || norm(p.id) === n);
  if (!all.length) throw new Error(`No project called "${name}". ${LABEL}`);
  if (all.length > 1) throw new Error(`More than one project matches "${name}": ${all.filter((p) => canRead(p, key)).map((p) => p.name).join(", ")}. Ask which one.`);
  const p = all[0];
  if (!canRead(p, key)) throw new Blocked(`Your access does not include the ${p.name} project.`, "Ask the owner to add you to that project.");
  if (need === "write" && !canWrite(p, key)) throw new Blocked(`You can read ${p.name} but you are not allowed to create or assign tasks there.`, "Ask someone who works in that project, or the owner, to assign it.");
  return p;
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const receipt = (key, tool, state, extra) => ({ tool, key: key.label, source: LABEL, data_as_of: state.clock, ...extra });

export function registerProjects(server, key) {
  const tool = (name, def, fn) => server.registerTool(name, def, audited(key, name, fn));

  tool("project_evidence", {
    title: "Look into a project (demo projects)",
    description: `Facts about a project you may read: overdue milestones, open and blocked tasks, dated updates, and what is missing, stale or conflicting. Every fact carries the project id, a date and its source. Do not assign blame without evidence. ${LABEL}`,
    inputSchema: { project: z.string().min(2).describe("Project name, e.g. Jaipur Installation") },
  }, async ({ project }) => {
    const s = adapter.read(); const p = findProject(s, project, key);
    const today = s.clock;
    const people = Object.fromEntries(p.members.map((m) => [m.id, m.name]));
    const overdue = p.milestones.filter((m) => m.status !== "done" && m.due < today).map((m) => ({ id: m.id, milestone: m.name, due: m.due, days_late: daysBetween(m.due, today) }));
    const open = p.tasks.filter((t) => t.status !== "done").map((t) => ({ id: t.id, title: t.title, assignee: people[t.assigneeId] || "nobody", status: t.status, waiting_for: t.waitingFor || null, material: t.materialRef || null, due: t.due }));
    const updates = p.updates.map((u) => ({ at: u.at, by: u.by, text: u.text }));
    const gaps = [];
    if (!p.delayReason && overdue.length) gaps.push("No documented reason for the delay. Do not guess one.");
    for (const u of p.updates) if (u.kind === "delivery" && "dispatchDate" in u && !u.dispatchDate) gaps.push(`The delivery update of ${u.at.slice(0, 10)} gives no dispatch date.`);
    const dates = [...new Set(p.updates.filter((u) => u.deliveryDate).map((u) => u.deliveryDate))];
    const conflicts = dates.length > 1 ? [`Delivery records disagree: ${p.updates.filter((u) => u.deliveryDate).map((u) => `${u.by} on ${u.at.slice(0, 10)} says ${u.deliveryDate}`).join("; ")}. Suggest checking with the transporter.`] : [];
    const last = p.updates.map((u) => u.at).sort().at(-1);
    const stale = last && daysBetween(last.slice(0, 10), today) > 5 ? [`No update for ${daysBetween(last.slice(0, 10), today)} days (last on ${last.slice(0, 10)}).`] : [];
    return { answer: { project: { id: p.id, name: p.name, branch: p.branch }, overdue_milestones: overdue, open_tasks: open, dated_updates: updates, missing: gaps, conflicting: conflicts, stale, documented_delay_reason: p.delayReason || null },
      receipt: receipt(key, "project_evidence", s, { project_id: p.id }) };
  });

  tool("find_project_member", {
    title: "Find a person in a project (demo projects)",
    description: `Finds active, assignable members of a project by name. If more than one person matches, ask which one using the details returned (role, city) and write nothing until the user chooses. ${LABEL}`,
    inputSchema: { project: z.string().min(2), name: z.string().min(1).describe("e.g. Neha") },
  }, async ({ project, name }) => {
    const s = adapter.read(); const p = findProject(s, project, key);
    const matches = p.members.filter((m) => m.active && norm(m.name).includes(norm(name))).map((m) => ({ id: m.id, name: m.name, role: m.role }));
    return { answer: { project: p.name, matches, note: matches.length > 1 ? "More than one person matches: ask which one, and create nothing yet." : matches.length ? "" : "Nobody active with that name in this project." },
      receipt: receipt(key, "find_project_member", s, { project_id: p.id }) };
  });

  tool("create_project_task", {
    title: "Create a task in a project (demo projects)",
    description: `Creates ONE follow-up task in a destination project, assigned to a member found with find_project_member, with a link back to the source project and material. The source project is not changed. Repeating the same request returns the same task. Confirm to the user only with the task id returned. ${LABEL}`,
    inputSchema: {
      destination: z.string().min(2).describe("Destination project, e.g. Procurement Follow-ups"), assignee_id: z.string().describe("Member id from find_project_member"),
      title: z.string().min(3).max(200), source_project: z.string().optional().describe("Where the finding came from, e.g. Jaipur Installation"),
      source_ref: z.string().optional().describe("The source task, milestone or material reference, e.g. JI-12 / MAT-4471"),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only if the user gave one"),
    },
  }, async ({ destination, assignee_id, title, source_project, source_ref, due }) => {
    const s = adapter.read();
    const dest = findProject(s, destination, key, "write");
    const who = dest.members.find((m) => m.id === assignee_id && m.active);
    if (!who) throw new Error(`That person is not an active member of ${dest.name}. Use find_project_member first.`);
    const src = source_project ? findProject(s, source_project, key) : null;
    // One stable action id per intended write: the same request finds the first task instead of a second.
    const action = createHash("sha256").update([key.id, dest.id, assignee_id, norm(title)].join("|")).digest("hex").slice(0, 16);
    const write = () => {
      const st = adapter.read(); const d = st.projects.find((p) => p.id === dest.id);
      const existing = d.tasks.find((t) => t.actionId === action);
      if (existing) return { task: existing, again: true };
      const id = `${d.id}-${d.nextId || d.tasks.length + 100}`; d.nextId = (d.nextId || d.tasks.length + 100) + 1;
      const t = { id, title, assigneeId: assignee_id, status: "open", due: due || null, actionId: action, createdBy: key.label, createdAt: new Date().toISOString(),
        source: src ? { projectId: src.id, project: src.name, ref: source_ref || null } : null };
      d.tasks.push(t); st.writes.push({ at: t.createdAt, by: key.id, action, task: id });
      adapter.write(st);
      if (process.env.VAANI_FIXTURE_TIMEOUT_AFTER_WRITE === "1") throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
      return { task: t, again: false };
    };
    let out, reconciled = false;
    try { out = write(); }
    catch (e) {
      if (e.code !== "ETIMEDOUT") throw e;
      // The answer was lost: look for the action before trying again, so no second task is made.
      const st = adapter.read(); const found = st.projects.find((p) => p.id === dest.id).tasks.find((t) => t.actionId === action);
      if (!found) return { answer: { status: "pending", note: "The project system did not confirm the write. It is pending until checked; nothing was created twice." }, receipt: receipt(key, "create_project_task", s, { action_id: action }) };
      out = { task: found, again: true }; reconciled = true;
    }
    const t = out.task;
    return { answer: { status: "created", task_id: t.id, destination: dest.name, assignee: who.name, assignee_role: who.role, title: t.title, due: t.due, source: t.source,
      link: `fixture://projects/${dest.id}/${t.id}`, already_existed: out.again, confirmed_after_reconnect: reconciled },
      receipt: receipt(key, "create_project_task", s, { action_id: action, project_id: dest.id }) };
  });

  tool("project_tasks", {
    title: "List tasks in a project (demo projects)",
    description: `Lists tasks in a project you may read, optionally for one person, so the user can see a task under its assignee. ${LABEL}`,
    inputSchema: { project: z.string().min(2), assignee: z.string().optional() },
  }, async ({ project, assignee }) => {
    const s = adapter.read(); const p = findProject(s, project, key);
    const people = Object.fromEntries(p.members.map((m) => [m.id, m.name]));
    let list = p.tasks.map((t) => ({ id: t.id, title: t.title, assignee: people[t.assigneeId] || "nobody", status: t.status, due: t.due, source: t.source || null }));
    if (assignee) list = list.filter((t) => norm(t.assignee).includes(norm(assignee)));
    return { answer: { project: p.name, tasks: list }, receipt: receipt(key, "project_tasks", s, { project_id: p.id }) };
  });

  tool("reassign_project_task", {
    title: "Reassign an existing task (demo projects)",
    description: `Gives an existing task to another member. If the request names a different project and it is unclear whether to move or copy the task, ask; do not guess. ${LABEL}`,
    inputSchema: { task_id: z.string(), assignee_id: z.string(), destination: z.string().optional(), mode: z.enum(["move", "copy"]).optional() },
  }, async ({ task_id, assignee_id, destination, mode }) => {
    const s = adapter.read();
    const from = s.projects.find((p) => p.tasks.some((t) => t.id === task_id));
    if (!from) throw new Error(`No task ${task_id}.`);
    findProject(s, from.name, key, "write");
    const to = destination ? findProject(s, destination, key, "write") : from;
    if (to.id !== from.id && !mode) return { answer: { status: "needs_clarification", question: `Move ${task_id} from ${from.name} to ${to.name}, or keep it there and make a copy in ${to.name}?` }, receipt: receipt(key, "reassign_project_task", s, {}) };
    const who = to.members.find((m) => m.id === assignee_id && m.active);
    if (!who) throw new Error(`That person is not an active member of ${to.name}.`);
    const st = adapter.read(); const f = st.projects.find((p) => p.id === from.id); const d = st.projects.find((p) => p.id === to.id);
    const t = f.tasks.find((x) => x.id === task_id);
    let result;
    if (to.id === from.id) { t.assigneeId = assignee_id; result = { status: "reassigned", task_id }; }
    else if (mode === "move") { f.tasks = f.tasks.filter((x) => x.id !== task_id); const id = `${d.id}-${d.nextId++}`; d.tasks.push({ ...t, id, assigneeId: assignee_id, movedFrom: task_id }); result = { status: "moved", task_id: id, from: task_id }; }
    else { const id = `${d.id}-${d.nextId++}`; d.tasks.push({ ...t, id, assigneeId: assignee_id, copiedFrom: task_id }); result = { status: "copied", task_id: id, original_kept: task_id }; }
    st.writes.push({ at: new Date().toISOString(), by: key.id, action: `reassign:${task_id}`, task: result.task_id }); adapter.write(st);
    return { answer: { ...result, assignee: who.name, destination: to.name, link: `fixture://projects/${to.id}/${result.task_id}` }, receipt: receipt(key, "reassign_project_task", s, { project_id: to.id }) };
  });
}
