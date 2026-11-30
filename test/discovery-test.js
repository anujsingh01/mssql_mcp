// Discovery interview checks. Scripted model: the interview's own rules, exactly. LIVE=1: the brief's Sales and
// Finance conversation with Claude, the way people would actually say it.
// Usage: node test/discovery-test.js   |   LIVE=1 node test/discovery-test.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDiscovery } from "../discovery/store.js";
import { createInterview } from "../discovery/interview.js";
import { warmClaude } from "../discovery/model.js";

const file = path.join(os.tmpdir(), `vaani-discovery-${process.pid}.sqlite`);
let pass = 0, fail = 0, n = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };
const store = openDiscovery(file);
const turn = async (iv, s, text) => { const r = await iv.submitTurn({ sessionId: s.id, turnId: `T-${++n}`, text }); console.log(`\n  ${s.person}: ${text}\n  Vaani: ${r.say}`); return r; };

if (!process.env.LIVE) {
  // Scripted model: answers chosen per utterance, so the interview's own rules are tested exactly.
  const replies = {
    "We track deals in Zoho. Month-end sales comes from the Finance workbook. Neha can confirm it.": { intent: "delegate", facts: [{ field: "workflow.systems", value: "Zoho for deals", quote: "We track deals in Zoho" }, { field: "sources.truth", scope: "month-end sales", value: "the Finance workbook", quote: "Month-end sales comes from the Finance workbook" }], referral: { person: "Neha", department: "Finance", field: "workflow.definitions", question: "What exactly counts in month-end sales?" }, ambiguity: { field: "workflow.definitions", question: "When you say sales, do you mean won deals or posted invoices?" }, recap: "Deals are in Zoho, and month-end sales come from Finance's workbook." },
    "Yes, that's right.": { intent: "confirm", facts: [], recap: "" },
    "What do you mean by source of truth?": { intent: "question", facts: [], explanation: "It means the report your manager would use to settle a disagreement about the number." },
    "Won deals for pipeline.": { intent: "answer", facts: [{ field: "workflow.definitions", scope: "pipeline", value: "won deals", quote: "Won deals for pipeline" }], recap: "Pipeline counts won deals." },
    "Actually pipeline counts open and won deals.": { intent: "correction", facts: [{ field: "workflow.definitions", scope: "pipeline", value: "open and won deals", quote: "pipeline counts open and won deals" }], recap: "Pipeline counts open and won deals." },
    "Let's pause here.": { intent: "pause", facts: [] },
    "Read it back.": { intent: "readback", facts: [] },
  };
  const model = async ({ user }) => { const said = user.match(/The person now says: "(.*)"$/s)[1]; return JSON.stringify(replies[said] || { intent: "smalltalk", facts: [] }); };
  const iv = createInterview({ store, model, company: "Northwind Kitchens (demo)" });
  const ws = iv.startWorkspace({ name: "Month-end pilot", sponsor: "Anuj", coordinator: "Rita", departments: ["Sales", "Finance"] });
  const o = iv.openSession({ workspaceId: ws.id, person: "Sales lead", role: "Sales lead", department: "Sales" });
  check("A session opens with a greeting and the first question", /I'm Vaani/.test(o.say) && /improve first/.test(o.say));
  const s = o.session;
  const r1 = await turn(iv, s, "We track deals in Zoho. Month-end sales comes from the Finance workbook. Neha can confirm it.");
  check("Many facts from one turn, each with its source sentence", r1.facts.length === 2 && r1.facts.every((f) => f.quote), r1.facts.map((f) => f.field).join(", "));
  check("The referral to Neha becomes an open question with her name", iv.gaps(ws.id).some((g) => g.owner_name === "Neha" && /month-end/.test(g.question)));
  check("An ambiguity is asked next, before anything else", /won deals or posted invoices/.test(r1.active_question));
  const again = await iv.submitTurn({ sessionId: s.id, turnId: "T-1", text: "We track deals in Zoho. Month-end sales comes from the Finance workbook. Neha can confirm it." });
  check("A repeated turn changes nothing (same facts, same gap)", again.repeated && store.one("SELECT COUNT(*) c FROM facts").c === 2 && store.one("SELECT COUNT(*) c FROM gaps").c === 1);
  const r2 = await turn(iv, s, "Yes, that's right.");
  check("A spoken yes confirms only what was just recapped", store.all("SELECT status FROM facts").every((f) => f.status === "confirmed") && /confirmed/.test(r2.say));
  const r3 = await turn(iv, s, "What do you mean by source of truth?");
  check("A question from the person is explained, nothing is filled, the same question returns", /settle a disagreement/.test(r3.say) && store.one("SELECT COUNT(*) c FROM facts").c === 2 && r3.active_question === r2.active_question);
  await turn(iv, s, "Won deals for pipeline.");
  const r5 = await turn(iv, s, "Actually pipeline counts open and won deals.");
  const revs = store.all("SELECT value, status, revision FROM facts WHERE scope = 'pipeline' ORDER BY n");
  check("A correction makes a new revision and keeps the old one", revs.length === 2 && revs[0].status === "superseded" && revs[1].revision === 2, revs.map((x) => `v${x.revision} ${x.value} (${x.status})`).join(" → "));
  await turn(iv, s, "Let's pause here.");
  const back = iv.openSession({ workspaceId: ws.id, person: "Sales lead", role: "Sales lead", department: "Sales" });
  check("Pause and resume: the same session comes back with the pending question", back.session.id === s.id && /Welcome back/.test(back.say) && back.say.includes(r5.active_question));
  // A second person saying something different about the same thing: both kept, marked disputed.
  const f = iv.openSession({ workspaceId: ws.id, person: "Neha", role: "Finance reviewer", department: "Finance" }).session;
  replies["Pipeline is only won deals."] = { intent: "answer", facts: [{ field: "workflow.definitions", scope: "pipeline", value: "only won deals", quote: "Pipeline is only won deals" }], recap: "Pipeline is only won deals." };
  await turn(iv, f, "Pipeline is only won deals.");
  check("Two people disagreeing are both kept and marked disputed", store.all("SELECT status FROM facts WHERE scope = 'pipeline' AND status = 'disputed'").length === 2);
  const rb = await turn(iv, f, "Read it back.");
  check("Read-back covers what is known and names what is still open", /Zoho/.test(rb.say) && /Still open/.test(rb.say) && /right\?/.test(rb.say));
  check("The discovery database is the company's own", openDiscovery.toString().includes('pack.data("discovery.sqlite")'));
} else {
  const model = warmClaude({});
  const iv = createInterview({ store, model, company: "Northwind Kitchens (demo)" });
  const ws = iv.startWorkspace({ name: "Month-end sales pilot", sponsor: "Anuj", coordinator: "Rita", departments: ["Sales", "Finance"] });
  const s = iv.openSession({ workspaceId: ws.id, person: "Rahul", role: "Sales lead", department: "Sales" }).session;
  const a = await turn(iv, s, "We track deals in Zoho. Month-end sales comes from the Finance workbook. Neha can confirm it.");
  check("Claude captures both sources from one sentence", a.facts.length >= 2 && /zoho/i.test(JSON.stringify(a.facts)) && /workbook/i.test(JSON.stringify(a.facts)), a.facts.map((f) => `${f.field}: ${f.value}`).join(" | "));
  check("Claude notes Neha, or asks what 'sales' means first", iv.gaps(ws.id).some((g) => /neha/i.test(g.owner_name || "")) || /won|invoice/i.test(a.active_question), a.active_question);
  const b = await turn(iv, s, "For the pipeline we use won deals. The month-end number is Finance's call, ask Neha.");
  check("The pipeline definition is captured and Neha holds the month-end question", /won deals/i.test(JSON.stringify(b.facts)) && iv.gaps(ws.id).some((g) => /neha/i.test(g.owner_name || "")), b.facts.map((f) => `${f.field}${f.scope ? `[${f.scope}]` : ""}: ${f.value}`).join(" | "));
  const f = iv.openSession({ workspaceId: ws.id, person: "Neha", role: "Finance reviewer", department: "Finance" }).session;
  const c = await turn(iv, f, "Posted invoices, excluding cancelled ones. I can send the April report.");
  check("Finance's definition is captured: posted invoices, cancellations excluded", /posted invoice/i.test(JSON.stringify(c.facts)) && /cancel/i.test(JSON.stringify(c.facts)), c.facts.map((x) => `${x.field}: ${x.value}`).join(" | "));
  check("Claude asks a useful follow-up (for example credit notes)", c.active_question.length > 10, c.active_question);
  const d = await turn(iv, f, "I'll check credit notes and come back.");
  check("'I'll check' keeps credit notes open, not invented", iv.gaps(ws.id).some((g) => /credit/i.test(g.question || "") || g.reason === "unknown") || !/credit notes? (are|is) (included|excluded)/i.test(JSON.stringify(d.facts)));
  const sp = iv.openSession({ workspaceId: ws.id, person: "Anuj", role: "Sponsor", department: "Management" }).session;
  const e = await turn(iv, sp, "Read me what we know.");
  check("The sponsor's read-back has both departments' definitions and the open items", /zoho/i.test(e.say) && /posted/i.test(e.say) && /open/i.test(e.say));
  console.log(`\n  Turn times: ${[a, b, c, d, e].map((x) => `${(x.ms / 1000).toFixed(1)} s`).join(", ")}`);
  model.stop();
}
store.close(); fs.rmSync(file, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
