// The discovery interview. Each spoken turn: the model reads it and proposes facts, ambiguities, a referral or an
// intent (question, pause, read back...). This code validates the proposal, saves the turn in one step, chooses
// the next question and writes what Vaani says. The model never decides what is stored or what is asked next.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pack from "../src/company.cjs";

const BANK = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "question-bank.json"), "utf8"));
const FIELDS = Object.fromEntries(BANK.topics.flatMap((t) => t.fields.map((f) => [f.id, { ...f, topic: t.id }])));
const TOPIC = Object.fromEntries(BANK.topics.map((t) => [t.id, t]));
const INTENTS = ["answer", "confirm", "correction", "question", "dont_know", "delegate", "skip", "pause", "finish", "readback", "smalltalk"];
const LANG = { "en-IN": "English", "hi-IN": "Hindi" };
const P = {
  "en-IN": { hello: (c, t) => `Hello! I'm Vaani. I'll learn how ${c} works, one conversation at a time. Talk naturally; you can say "read it back", "skip" or "pause" any time. ${t}`,
    back: (topic, q) => `Welcome back. We were on ${topic}. ${q}`, saved: "Okay, everything so far is saved. Say resume when you're ready.", confirmed: "Thanks, I've marked that as confirmed.",
    noted: (who) => `I'll ask ${who} about that.`, mine: "I'll keep that open for you.", nobody: "No problem, I've kept it open.", who: "Who could answer that?",
    skipped: "Okay, I'll leave that open.", backto: (q) => `Back to my question: ${q}`, done: "That covers everything I need for now.",
    nothing: "Nothing is captured yet.", open: "Still open", waiting: (who) => `waiting on ${who}`, right: "Is all of that right?", heard: "Sorry, I didn't catch that. Could you say it again?" },
  "hi-IN": { hello: (c, t) => `नमस्ते! मैं वाणी हूँ। मैं समझूँगी कि ${c} में काम कैसे होता है। आराम से बोलिए; कभी भी "दोहराओ", "छोड़ो" या "रुको" कह सकते हैं। ${t}`,
    back: (topic, q) => `फिर से स्वागत है। हम ${topic} पर थे। ${q}`, saved: "ठीक है, अब तक का सब सेव हो गया। जब तैयार हों, फिर से शुरू कहिए।", confirmed: "धन्यवाद, मैंने इसे पक्का कर दिया।",
    noted: (who) => `मैं ${who} से इस बारे में पूछ लूँगी।`, mine: "मैं इसे आपके लिए खुला रखती हूँ।", nobody: "कोई बात नहीं, इसे खुला रखा है।", who: "इसका जवाब कौन दे सकता है?",
    skipped: "ठीक है, इसे खुला छोड़ती हूँ।", backto: (q) => `अब मेरे सवाल पर: ${q}`, done: "अभी के लिए मुझे जो चाहिए था, सब मिल गया।",
    nothing: "अभी कुछ दर्ज नहीं हुआ।", open: "अभी बाकी", waiting: (who) => `${who} के जवाब का इंतज़ार`, right: "क्या यह सब सही है?", heard: "माफ़ कीजिए, समझ नहीं पाई। फिर से कहेंगे?" },
};

export function createInterview({ store, model, company = pack.company.name }) {
  const now = () => new Date().toISOString();
  const nextId = (prefix, table) => `${prefix}-${store.one(`SELECT COUNT(*) n FROM ${table}`).n + 101}`;
  const phrases = (lang) => P[lang] || P["en-IN"];
  const current = (wsId) => store.all("SELECT * FROM facts WHERE workspace_id = ? AND status IN ('proposed','confirmed','disputed') ORDER BY n", wsId);
  const gapsOf = (wsId) => store.all("SELECT * FROM gaps WHERE workspace_id = ? AND status = 'open' ORDER BY n", wsId);
  const skipsOf = (wsId) => store.all("SELECT field FROM skips WHERE workspace_id = ?", wsId).map((r) => r.field);

  function startWorkspace({ name, sponsor, coordinator, departments }) {
    const id = nextId("W", "workspaces");
    store.run("INSERT INTO workspaces VALUES (?, ?, ?, ?, ?, ?, 'open', ?)", id, name, sponsor, coordinator, JSON.stringify(departments || []), BANK.version, now());
    return store.workspace(id);
  }

  /** Field status across the whole project: confirmed, proposed, waiting on someone, skipped, or open. */
  function coverage(wsId) {
    const facts = current(wsId), gaps = gapsOf(wsId), skips = skipsOf(wsId);
    return BANK.topics.map((t) => ({ topic: t.id, label: t.label, fields: t.fields.map((f) => {
      const fx = facts.filter((x) => x.field === f.id), g = gaps.find((x) => x.field === f.id);
      const status = fx.some((x) => x.status === "confirmed") ? "confirmed" : fx.length ? "proposed" : g ? "waiting" : skips.includes(f.id) ? "skipped" : "open";
      return { id: f.id, label: f.label, required: !!f.required, status, values: fx.map((x) => ({ n: x.n, value: x.value, scope: x.scope, status: x.status, author: x.author })), waiting_on: g?.owner_name || null };
    }) }));
  }

  // The next question: the first required open field of the current topic, then its other open fields once, then the next topic.
  function nextQuestion(s, wsId, preferField = null) {
    const cov = coverage(wsId), asked = new Set(s.asked);
    const open = (f) => f.status === "open";
    const all = cov.flatMap((t) => t.fields), fresh = all.some((f) => open(f) && !asked.has(f.id));
    if (preferField && FIELDS[preferField] && all.find((f) => f.id === preferField && open(f)) && !(asked.has(preferField) && fresh)) return { field: preferField, topic: FIELDS[preferField].topic };
    const order = [...BANK.topics.slice(BANK.topics.findIndex((t) => t.id === s.topic)), ...BANK.topics.slice(0, BANK.topics.findIndex((t) => t.id === s.topic))];
    for (const t of order) {
      const fs_ = cov.find((c) => c.topic === t.id).fields;
      const pick = fs_.find((f) => open(f) && f.required && !asked.has(f.id)) || fs_.find((f) => open(f) && !asked.has(f.id)) || (!fresh && fs_.find((f) => open(f) && f.required));
      if (pick) return { field: pick.id, topic: t.id };
    }
    return null;
  }

  function openSession({ workspaceId, person, role, department, lang = "en-IN" }) {
    const found = store.one("SELECT id FROM sessions WHERE workspace_id = ? AND person = ? AND status IN ('open','paused') ORDER BY created_at DESC", workspaceId, person);
    const p = phrases(lang);
    if (found) {
      store.run("UPDATE sessions SET status = 'open', lang = ?, updated_at = ? WHERE id = ?", lang, now(), found.id);
      const s = store.session(found.id);
      return { session: s, say: p.back(TOPIC[s.topic].label, s.active_question), coverage: coverage(workspaceId) };
    }
    const id = nextId("S", "sessions"), first = BANK.topics[0];
    store.run(`INSERT INTO sessions (id, workspace_id, person, role, department, lang, topic, active_field, active_question, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`, id, workspaceId, person, role, department, lang, first.id, first.fields[0].id, first.opening, now(), now());
    const s = store.session(id), q = nextQuestion(s, workspaceId);
    const question = q ? FIELDS[q.field].ask : first.opening;
    store.run("UPDATE sessions SET topic = ?, active_field = ?, active_question = ?, asked = ? WHERE id = ?", q?.topic || first.id, q?.field || null, question, JSON.stringify(q ? [q.field] : []), id);
    return { session: store.session(id), say: p.hello(company, question), coverage: coverage(workspaceId) };
  }

  function prompt(s, ws, text) {
    const facts = current(ws.id).map((f) => `- ${f.field}${f.scope ? ` [${f.scope}]` : ""}: ${f.value} (${f.status}, said by ${f.author})`).join("\n") || "(none yet)";
    const recent = store.all("SELECT speaker, text FROM turns WHERE session_id = ? ORDER BY at DESC LIMIT 6", s.id).reverse().map((t) => `${t.speaker}: ${t.text}`).join("\n");
    const pending = current(ws.id).filter((f) => s.pending.includes(f.n)).map((f) => `#${f.n} ${f.field}: ${f.value}`).join("; ") || "none";
    const fieldList = BANK.topics.map((t) => `${t.label}:\n${t.fields.map((f) => `  ${f.id}${f.scoped ? ` (needs scope: the ${f.scoped})` : ""} = ${f.label}`).join("\n")}`).join("\n");
    const system = `You are Vaani's discovery interviewer for ${company}. Through natural spoken conversation you learn how the company works, so Vaani can be set up for it. You are warm, brief and sharp, like an experienced consultant.
Speech reaches you as a transcript and may contain slips. You never invent facts: a value is only what the person actually said. Never infer a date, a person, an approval, a vendor or a financial definition from silence.
Reply with ONLY this JSON:
{"intent": one of ${JSON.stringify(INTENTS)},
 "facts": [{"field": "<field id from the list>", "scope": "<term or measure, only for fields that need scope, else null>", "value": "<what they said, short, in their words>", "quote": "<exact words from the transcript>"}],
 "ambiguity": null or {"field": "<field id>", "question": "<one short clarifying question>"},
 "referral": null or {"person": "<name>", "department": "<if said>", "field": "<field id>", "question": "<the exact question to send them>"},
 "explanation": "<only for intent question: a plain-language explanation, one or two sentences>",
 "recap": "<one short spoken sentence of what you understood from this turn, empty if nothing new>",
 "next_field": "<the open field id most useful to ask next, given what they are talking about, or null>",
 "next_question": "<how you would naturally ask about next_field now, one short sentence that follows on from what they just said>"}
Rules:
- When someone gives a definition, first probe its edges that would change the number (returns, credit notes, cancellations, discounts, free goods), unless already covered.
- Follow the thread like a good interviewer: pick next_field from what the person is talking about, not the order of the list. One question at a time.
- Put each fact in the right field. workflow.definitions = what a term or number COUNTS (scope = the term, e.g. "month-end sales" means "posted invoices, excluding cancelled"). sources.truth = WHICH report or system settles it (scope = the measure, e.g. "month-end sales": "Finance workbook"). A promised report is details.sample.
- Capture EVERY supported fact from a long answer, across any topic, not only the field that was asked.
- Ambiguity first: if a term could mean two different things that change the numbers (for example "sales" as won deals or as posted invoices), or a number/unit may be misheard (fifteen or fifty), set "ambiguity".
- Whenever the person names someone who knows or can confirm something, fill "referral", even inside a normal answer.
- If they say someone else knows, set intent "delegate" and "referral". If they simply do not know, intent "dont_know".
- "I'll check X" or "I'll come back on X" is an open item they own: intent "delegate" with referral person = the speaker and the question about X. It is NOT a pause.
- If they ask what you mean, intent "question" with an explanation; do not fill any field from a question.
- "yes", "correct", "that's right" right after your recap is intent "confirm". Changing an earlier answer is "correction" (give the new fact).
- "read it back"/"what do we have" is "readback"; "pause"/"stop for now" is "pause"; "that's all"/"finish" is "finish"; "skip" is "skip".
- Write recap and question text in ${LANG[s.lang] || "English"}.
Fields:
${fieldList}`;
    const user = `Person: ${s.person} (${s.role}, ${s.department}). Project: ${ws.name}.
Known so far:
${facts}
Awaiting confirmation: ${pending}
Recent conversation:
${recent || "(start)"}
Already asked (do not ask these again unless the person returns to them): ${s.asked.join(", ") || "none"}
Vaani's current question (field ${s.active_field}): ${s.active_question}
The person now says: "${text}"`;
    return { system, user };
  }

  function validate(raw) {
    let v = raw;
    if (typeof raw === "string") { try { v = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { return null; } }
    if (!v || !INTENTS.includes(v.intent)) return null;
    const str = (x, n = 400) => (typeof x === "string" ? x.trim().slice(0, n) : "");
    const facts = (Array.isArray(v.facts) ? v.facts : []).filter((f) => FIELDS[f?.field] && str(f.value))
      .map((f) => ({ field: f.field, scope: FIELDS[f.field].scoped ? str(f.scope, 60) || null : null, value: str(f.value), quote: str(f.quote, 300) }));
    const amb = v.ambiguity && FIELDS[v.ambiguity.field] && str(v.ambiguity.question) ? { field: v.ambiguity.field, question: str(v.ambiguity.question) } : null;
    const ref = v.referral && str(v.referral.person) ? { person: str(v.referral.person, 80), department: str(v.referral.department, 60) || null, field: FIELDS[v.referral.field] ? v.referral.field : null, question: str(v.referral.question) } : null;
    return { intent: v.intent, facts, ambiguity: amb, referral: ref, explanation: str(v.explanation, 500), recap: str(v.recap, 300), next_field: FIELDS[v.next_field] ? v.next_field : null, next_question: str(v.next_question, 300) };
  }

  function readBack(wsId, lang = "en-IN") {
    const p = phrases(lang), cov = coverage(wsId), lines = [], open = [];
    for (const t of cov) {
      const say = (f, v) => (f.id === "workflow.definitions" && v.scope ? `${v.scope} means ${v.value}` : v.scope ? `for ${v.scope}, ${v.value}` : v.value);
      const got = t.fields.filter((f) => f.values.length).map((f) => `${f.label}: ${f.values.map((v) => `${say(f, v)}${v.status === "disputed" ? ` (${v.author} says so; another answer differs)` : ""}`).join("; ")}`);
      if (got.length) lines.push(`${t.label}. ${got.join(". ")}.`);
      for (const f of t.fields) if (f.required && (f.status === "open" || f.status === "waiting")) open.push(f.waiting_on ? `${f.label} (${p.waiting(f.waiting_on)})` : f.label);
    }
    const waiting = open.filter((o) => /\(/.test(o)), rest = open.filter((o) => !/\(/.test(o));
    const openText = open.length ? ` ${p.open}: ${[...waiting, ...rest].slice(0, 3).join(", ")}${open.length > 3 ? (lang === "hi-IN" ? `, और ${open.length - 3} और` : `, and ${open.length - 3} more on screen`) : ""}.` : "";
    // Who we are waiting on, in their own words (from the open questions).
    const owed = gapsOf(wsId).filter((g) => g.owner_name).slice(0, 3).map((g) => `${g.owner_name}: ${g.question}`);
    const waitText = owed.length ? ` ${lang === "hi-IN" ? "इनके जवाब का इंतज़ार" : "Waiting on"} ${owed.join("; ")}` : "";
    const text = lines.length ? `${lines.join(" ")}${waitText}${openText}` : p.nothing;
    return { text, sections: cov, open };
  }

  /** One spoken turn. A repeated turn ID returns the stored result and changes nothing. */
  async function submitTurn({ sessionId, turnId, text }) {
    const seen = store.one("SELECT result FROM turns WHERE id = ?", turnId);
    if (seen) return { ...JSON.parse(seen.result), repeated: true };
    const s = store.session(sessionId), ws = store.workspace(s.workspace_id), p = phrases(s.lang);
    const t0 = Date.now();
    const { system, user } = prompt(s, ws, text);
    let raw = null, err = null;
    try { raw = await model({ system, user }); } catch (e) { err = e.message; }
    const v = validate(raw);
    if (!v) return { say: p.heard, intent: "unclear", error: err || "The model's reply could not be used.", facts: [], coverage: coverage(ws.id), active_question: s.active_question, ms: Date.now() - t0 };

    const result = store.tx(() => {
      store.run("INSERT INTO turns (id, session_id, at, speaker, text, intent) VALUES (?, ?, ?, ?, ?, ?)", turnId, s.id, now(), s.person, text, v.intent);
      const saved = [];
      // Facts: a new value for the same field and scope from the same person replaces their earlier one (a revision).
      for (const f of v.facts) {
        const prev = store.one("SELECT n, revision, author FROM facts WHERE workspace_id = ? AND field = ? AND IFNULL(scope,'') = IFNULL(?,'') AND status IN ('proposed','confirmed') ORDER BY n DESC", ws.id, f.field, f.scope);
        const sameAuthor = prev && prev.author === s.person;
        if (prev && sameAuthor) store.run("UPDATE facts SET status = 'superseded' WHERE n = ?", prev.n);
        // A different person saying something else about the same thing is kept side by side, marked disputed.
        const disputed = prev && !sameAuthor && store.one("SELECT value FROM facts WHERE n = ?", prev.n).value.toLowerCase() !== f.value.toLowerCase();
        if (disputed) store.run("UPDATE facts SET status = 'disputed' WHERE n = ?", prev.n);
        const r = store.run(`INSERT INTO facts (workspace_id, field, scope, value, status, revision, supersedes, author, department, source_turn, quote, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ws.id, f.field, f.scope, f.value, disputed ? "disputed" : "proposed", sameAuthor ? prev.revision + 1 : 1, sameAuthor ? prev.n : null, s.person, s.department, turnId, f.quote, now());
        saved.push({ n: Number(r.lastInsertRowid), ...f, disputed: !!disputed });
      }
      let pending = saved.length ? saved.map((f) => f.n) : s.pending;
      let lead = v.recap, prefer = v.ambiguity ? null : v.next_field, question = null, field = null, status = "open", gap = null;
      if (v.intent === "confirm" && s.pending.length) {
        store.run(`UPDATE facts SET status = 'confirmed', confirmed_by = ?, confirmed_at = ? WHERE n IN (${s.pending.map(() => "?").join(",")}) AND status = 'proposed'`, s.person, now(), ...s.pending);
        lead = p.confirmed; pending = [];
      }
      if (v.intent === "delegate" || v.intent === "dont_know" || v.referral) {
        const gf = v.referral?.field || s.active_field, owner = v.referral?.person || null, q = v.referral?.question || FIELDS[gf]?.ask || s.active_question;
        // The same person named again for the same thing reuses the open question (one handoff, not two).
        const same = store.one("SELECT n FROM gaps WHERE workspace_id = ? AND field = ? AND status = 'open' AND IFNULL(lower(owner_name),'') = IFNULL(lower(?),'')", ws.id, gf, owner);
        if (!same) store.run(`INSERT INTO gaps (workspace_id, field, scope, reason, owner_name, owner_department, question, status, source_turn, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
          ws.id, gf, s.active_scope, owner ? "referred" : "unknown", owner, v.referral?.department || null, q, turnId, now());
        gap = { field: gf, owner, question: q, reused: !!same };
        const self = gap?.owner && s.person.toLowerCase().includes(gap.owner.toLowerCase());
        lead = [v.recap, gap?.owner ? (self ? p.mine : p.noted(gap.owner)) : p.nobody].filter(Boolean).join(" ");
        if (v.intent === "confirm") lead = p.confirmed;
      }
      if (v.intent === "skip") { store.run("INSERT OR REPLACE INTO skips VALUES (?, ?, 'skipped by participant', ?, ?)", ws.id, s.active_field, s.person, now()); lead = p.skipped; }
      if (v.intent === "question") { question = s.active_question; field = s.active_field; lead = `${v.explanation} ${p.backto(s.active_question)}`.trim(); }
      if (v.intent === "pause") { status = "paused"; question = s.active_question; field = s.active_field; lead = p.saved; }
      if (v.intent === "readback" || v.intent === "finish") {
        const rb = readBack(ws.id, s.lang);
        lead = `${rb.text} ${p.right}`; question = s.active_question; field = s.active_field;
        pending = current(ws.id).filter((f) => f.status === "proposed").map((f) => f.n); // a "yes" now confirms what was just read back
        if (v.intent === "finish") status = "finished";
      }
      // The next question: a clarification first, then what the model suggested if it is still open, then the next open field.
      if (!question) {
        if (v.ambiguity) { question = v.ambiguity.question; field = v.ambiguity.field; }
        else {
          const sNow = { ...s, asked: s.asked };
          const nq = nextQuestion(sNow, ws.id, prefer);
          // The model's own wording is used when the field it chose is the one asked; otherwise the bank's question.
          if (nq) { field = nq.field; question = nq.field === v.next_field && v.next_question ? v.next_question : FIELDS[nq.field].ask; s.topic = nq.topic; } else { question = ""; lead = `${lead} ${p.done}`.trim(); }
        }
      }
      const asked = [...new Set([...s.asked, field].filter(Boolean))];
      store.run("UPDATE sessions SET topic = ?, active_field = ?, active_question = ?, pending = ?, asked = ?, status = ?, updated_at = ? WHERE id = ?",
        s.topic, field, question, JSON.stringify(pending), JSON.stringify(asked), status, now(), s.id);
      const say = v.intent === "readback" || v.intent === "finish" || v.intent === "question" || v.intent === "pause" ? lead : [lead, question].filter(Boolean).join(" ");
      const out = { say, intent: v.intent, facts: saved, gap, ambiguity: v.ambiguity, pending, active_field: field, active_question: question, status, coverage: coverage(ws.id), ms: Date.now() - t0 };
      store.run("UPDATE turns SET result = ? WHERE id = ?", JSON.stringify(out), turnId);
      return out;
    });
    return result;
  }

  function confirmFacts(sessionId, ns) {
    const s = store.session(sessionId);
    if (!ns.length) return 0;
    const r = store.run(`UPDATE facts SET status = 'confirmed', confirmed_by = ?, confirmed_at = ? WHERE n IN (${ns.map(() => "?").join(",")}) AND status = 'proposed' AND workspace_id = ?`, s.person, now(), ...ns, s.workspace_id);
    store.run("UPDATE sessions SET pending = ? WHERE id = ?", JSON.stringify(s.pending.filter((n) => !ns.includes(n))), s.id);
    return Number(r.changes);
  }
  function editFact(sessionId, n, value) {
    const s = store.session(sessionId), f = store.one("SELECT * FROM facts WHERE n = ? AND workspace_id = ?", n, s.workspace_id);
    if (!f) return null;
    store.run("UPDATE facts SET status = 'superseded' WHERE n = ?", n);
    const r = store.run(`INSERT INTO facts (workspace_id, field, scope, value, status, revision, supersedes, author, department, source_turn, quote, created_at)
      VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?)`, f.workspace_id, f.field, f.scope, String(value).trim(), f.revision + 1, n, s.person, s.department, "edit", "", now());
    return Number(r.lastInsertRowid);
  }

  return { bank: BANK, startWorkspace, openSession, submitTurn, readBack, coverage, confirmFacts, editFact, gaps: gapsOf,
    workspaces: () => store.all("SELECT * FROM workspaces ORDER BY created_at DESC"), session: store.session };
}
