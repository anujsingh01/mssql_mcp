// The KPI walk-through: Vaani states each KPI with its real number and the person confirms or corrects it.
// Usage: node test/kpi-review-test.js   (scripted replies)   |   LIVE=1 node test/kpi-review-test.js   (Claude reads the replies)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDiscovery } from "../discovery/store.js";
import { createKpiReview } from "../discovery/kpi-review.js";
import { createKpiEngine, loadKpis } from "../discovery/kpi-engine.js";
import { createInterview } from "../discovery/interview.js";
import { warmClaude } from "../discovery/model.js";

const file = path.join(os.tmpdir(), `vaani-kpi-${process.pid}.sqlite`);
let pass = 0, fail = 0, n = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const store = openDiscovery(file), engine = createKpiEngine(), kpis = loadKpis();
const scripted = { "Yes, that's right.": { intent: "confirm", ack: "Great." }, "Credit notes should be taken out too.": { intent: "correction", note: "also take out credit notes", ack: "So credit notes come out too." },
  "What do you mean by basic price?": { intent: "question", explanation: "Basic price is the invoice price before discounts and taxes." }, "Ask Neha about this one.": { intent: "delegate", referral: { person: "Neha", question: "Is revenue per piece domestic revenue divided by domestic pieces?" } },
  "Let's pause.": { intent: "pause" }, "Where are we?": { intent: "readback" } };
const model = process.env.LIVE ? warmClaude({}) : async ({ user }) => JSON.stringify(scripted[user.match(/replies: "(.*)"$/s)[1]] || { intent: "repeat" });
const iv = createInterview({ store, model, company: "TTK Prestige" });
const kr = createKpiReview({ store, model, engine, kpis, company: "TTK Prestige" });
const ws = iv.startWorkspace({ name: "TTK KPI check", sponsor: "Owner", coordinator: "Owner", departments: ["Finance", "Sales"] });
const o = kr.openKpiSession({ workspaceId: ws.id, person: "Priya", role: "Head of Finance", department: "Finance" });
console.log(`\n  Vaani: ${o.say}`);
check("The walk-through opens with the KPI count and a Finance KPI with its real number", /53 KPIs/.test(o.say) && o.kpi.group !== "Quantity" && /₹|%/.test(o.kpi.number || ""), `${o.kpi.name}: ${o.kpi.number}`);
const s = o.session;
const say = async (text) => { const r = await kr.submit({ sessionId: s.id, turnId: `K-${++n}`, text }); console.log(`\n  Priya: ${text}\n  Vaani: ${r.say}`); return r; };
const first = o.kpi;
const r1 = await say("Yes, that's right.");
check("“Right” confirms the KPI with its number, and the next KPI follows", kr.latest(ws.id)[first.id]?.status === "confirmed" && kr.latest(ws.id)[first.id]?.number === first.number && r1.kpi && r1.kpi.id !== first.id, r1.kpi?.name);
const second = r1.kpi;
const r2 = await say("Credit notes should be taken out too.");
check("A correction is recorded in the person's words and the walk-through moves on", kr.latest(ws.id)[second.id]?.status === "corrected" && /credit notes/i.test(kr.latest(ws.id)[second.id]?.note || ""), kr.latest(ws.id)[second.id]?.note);
const third = r2.kpi;
const r3 = await say("What do you mean by basic price?");
check("A question is explained and the same KPI is asked again", r3.kpi?.id === third.id && /price/i.test(r3.say));
const r4 = await say("Ask Neha about this one.");
check("“Ask Neha” records an open question for Neha on that KPI", kr.latest(ws.id)[third.id]?.status === "waiting" && store.one("SELECT owner_name FROM gaps WHERE field = ?", `kpi:${third.id}`)?.owner_name === "Neha");
const again = await kr.submit({ sessionId: s.id, turnId: `K-${n}`, text: "Ask Neha about this one." });
check("A repeated turn changes nothing", again.repeated && store.one("SELECT COUNT(*) c FROM gaps").c === 1);
const r5 = await say("Where are we?");
check("Read-back gives the counts so far", /1 confirmed, 1 corrected and 1 waiting/.test(r5.say), r5.say.slice(0, 90));
const r6 = await say("Let's pause.");
const back = kr.openKpiSession({ workspaceId: ws.id, person: "Priya", role: "Head of Finance", department: "Finance" });
check("Pause and resume picks up at the same KPI", back.session.id === s.id && back.kpi.id === r4.kpi.id && /Welcome back/.test(back.say));
const other = kr.openKpiSession({ workspaceId: ws.id, person: "Ravi", role: "Head of Sales", department: "Sales" });
check("A second person starts with their own department's KPIs and skips what is already confirmed", other.kpi.group === "Quantity" && !other.session.kpi_queue.includes(first.id), other.kpi.name);
if (process.env.LIVE) { console.log(`\n  Claude turn times: ${[r1, r2, r3, r4, r5].map((r) => `${(r.ms / 1000).toFixed(1)} s`).join(", ")}`); model.stop(); }
store.close(); engine.close(); fs.rmSync(file, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
