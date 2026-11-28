# Vaani and Voice to Tick: how they work together

Brief for the Voice to Tick agent or developer. Written 25 November 2026.

## The split

| | Vaani | Voice to Tick |
|---|---|---|
| Job | Answers questions about the numbers, by voice | Records and chases work: tasks, owners, dates, replies, escalation |
| Data it owns | Nothing of record. Reads TTK's SQL Server (Bi_Data, read-only) and keeps a rebuildable copy on the laptop | Tasks, notes, people, meetings, roles, audit (PostgreSQL on its server) |
| Where it runs | Desktop app (Electron) + a key server (Node, MCP) + Claude | Desktop app + phone + server (Fastify, PostgreSQL) |

Rule: **numbers live in SQL Server, work lives in Voice to Tick, Vaani sits in between.** Vaani never stores tasks, and Voice to Tick never copies sales figures except as evidence text on a task.

## What already works (no Voice to Tick changes were needed)

Vaani signs in like the Voice to Tick desktop app (`POST /v1/auth/device`, token kept encrypted in the macOS keychain) and uses the existing routes:

- People: `GET /v1/sync/pull` (type `person`), matched by name, job title or department.
- Create a task: `POST /v1/sync/push` with `op: "task"`, a stable `key` per request (repeating a request returns the first task), `source: "Vaani"`, owner or `ownerName: "Needs an owner"`, due date, and the evidence in `detail`.
- Find tasks: `GET /v1/sync/pull` (types `task`, `event`), filtered by owner, status or words such as a dealer code.
- Add a note: `POST /v1/sync/push` with `op: "event"`, `kind: "note"`.
- Change status or date: `POST /v1/sync/push` with `op: "task"` and the task id.

Tested against the Voice to Tick demo server: `node test/tasks-test.js` in the Vaani project (8 checks).

## What Voice to Tick should add (in order)

### 1. A small task API for other apps
The sync feed works, but it was made for laptops replaying changes. Other apps need plain routes, under the same company rules and roles:

- `POST /v1/tasks` with an `Idempotency-Key` header. Body: `title, ownerId | ownerName, due, detail, priority, source, externalRef, links[]`. Returns the task (the first one again for a repeated key).
- `GET /v1/tasks?owner=&status=&q=&externalRef=&updatedSince=`
- `GET /v1/tasks/:id` with its timeline.
- `PATCH /v1/tasks/:id` for status, due, owner.
- `POST /v1/tasks/:id/notes`
- Allow these for device tokens (the phone route `PATCH /v1/phone/tasks/:id` refuses Vaani's device token today).

### 2. Business fields on a task
Add optional, indexed fields so tasks can be found by them, instead of words in `detail`:
`branchCode`, `dealerCode` (customer code), `productCode`, `region`, `externalRef` (for example `vaani:<answer id>`), and `evidence` (JSON: the figures, period, data-as-of date and rules version from Vaani's receipt).

### 3. People carry their Vaani access
Voice to Tick already holds people, managers, roles and Microsoft sign-in. Make it the single place that says what each person may see in Vaani:
- per person: `vaaniRole` (owner, finance, sales_head, region_head, branch_manager, channel_head, category_head, supply, service, rep, it) and `vaaniScope` (branches, regions, channels, segments, rep codes);
- `GET /v1/me` returns them; Vaani's key server then builds the person's key from this instead of its own file (`companies/ttk-prestige/keys.json`).
Then signing in once with Microsoft gives a person both their tasks and their own slice of the numbers.

### 4. Approvers
From the POC brief: approval rules configurable by action, department and branch. Store them in Voice to Tick. If an action needs approval and nobody is mapped, the task stays pending and shows the missing assignment.

### 5. Tell Vaani when work changes (optional)
A webhook, or `updatedSince` polling, so Vaani can say "Ravi confirmed Friday" without being asked.

### 6. Numbers inside Voice to Tick (later)
Vaani's key server can answer over HTTP as well as MCP. Then Voice to Tick's Talk button and its briefings can ask "how is Chennai against target?" and get the same certified answer, with the same per-person filter. One voice assistant for both numbers and work.

## Rules both sides keep
- Every call carries the signed-in person; each app enforces its own rules again on read and write.
- Vaani confirms a task to the user only after Voice to Tick returns its id.
- A repeated request returns the original task, never a duplicate.
- No sales rows are copied into Voice to Tick beyond the evidence text the user agreed to attach.
- Real TTK data stays inside TTK's network for the private rollout; the hosted demo uses made-up data (POC brief, page 1).

## How to test together
1. Run the Voice to Tick demo server (`npm run demo` in the Minutes project).
2. In Vaani: Settings, Tasks: Voice to Tick, "Use the Voice to Tick demo on this Mac".
3. As the Chennai branch manager, say: "Which of my customers stopped buying?", then "Give Ravi the two biggest ones to check by Friday", then "Ravi Kumar", then "What is left on Ravi Kumar's cases?".
4. Expected: Vaani asks which Ravi, creates two tasks once, and reads them back with status and notes. In Voice to Tick they show source "Vaani", owner Ravi Kumar, due 27 November.
5. After step 1 above is built, switch Vaani's task tools from the sync feed to `/v1/tasks` and rerun `node test/tasks-test.js`.
