// The KPI walk-through. For each of the company's KPIs Vaani says how it counts it and the number it gets from the
// company's data, and the person says right, corrects it, does not know, or names who knows. The model only reads
// the reply; the KPI wording and numbers come from code, so what is said is always exactly what is calculated.
import pack from "../src/company.cjs";

const INTENTS = ["confirm", "correction", "answer", "dont_know", "delegate", "question", "repeat", "skip", "pause", "readback", "finish"];
const LANG = { "en-IN": "English", "hi-IN": "Hindi" };
const W = {
  "en-IN": { intro: (c, n) => `Let's check ${c}'s ${n} KPIs together. For each one I'll tell you how I count it and the number I get from your data, as of today. Just tell me if it's right, or what's different. You can also say "skip", "ask someone", "read it back" or "pause".`,
    back: (n) => `Welcome back. ${n} KPIs to go.`, right: "Is that how you count it?", gives: "That comes to", noNum: (why) => `I can't work out the number yet: ${why}.`,
    unknown: "I don't know how this one is counted yet.", confirmed: "Thanks, confirmed.", corrected: "Noted. I'll change how I count it and check the number again.",
    open: "Okay, I'll keep that one open.", ask: (who) => `I'll ask ${who}.`, skipped: "Okay, skipping it for now.", saved: "Okay, all saved. Open Discovery again to carry on.",
    done: "That's every KPI. Thank you!", sofar: (c, k, w, l) => `So far ${c} confirmed, ${k} corrected and ${w} waiting on someone; ${l} still to go.`, fixes: "Corrected", waits: "Waiting on" },
  "hi-IN": { intro: (c, n) => `चलिए ${c} के ${n} KPI साथ में देखते हैं। हर एक के लिए मैं बताऊँगी कि मैं इसे कैसे गिनती हूँ और आपके डेटा से आज का आंकड़ा क्या आता है। बस बताइए सही है या क्या अलग है।`,
    back: (n) => `फिर से स्वागत है। ${n} KPI बाकी हैं।`, right: "क्या आप इसे ऐसे ही गिनते हैं?", gives: "इससे आता है", noNum: (why) => `अभी आंकड़ा नहीं निकल सकता: ${why}.`,
    unknown: "मुझे अभी नहीं पता कि यह कैसे गिना जाता है।", confirmed: "धन्यवाद, पक्का हो गया।", corrected: "नोट कर लिया। मैं गिनने का तरीका बदलकर आंकड़ा फिर जाँचूँगी।",
    open: "ठीक है, इसे खुला रखती हूँ।", ask: (who) => `मैं ${who} से पूछ लूँगी।`, skipped: "ठीक है, अभी इसे छोड़ते हैं।", saved: "ठीक है, सब सेव हो गया।",
    done: "सारे KPI हो गए। धन्यवाद!", sofar: (c, k, w, l) => `अब तक ${c} पक्के, ${k} बदले गए और ${w} किसी के जवाब के इंतज़ार में; ${l} बाकी।`, fixes: "बदले गए", waits: "इंतज़ार" },
};

export function createKpiReview({ store, model, engine, kpis, company = pack.company.name }) {
  const now = () => new Date().toISOString();
  const byId = Object.fromEntries(kpis.map((k) => [k.id, k]));
  const w = (lang) => W[lang] || W["en-IN"];
  const latest = (wsId) => Object.fromEntries(store.all("SELECT * FROM kpi_reviews WHERE workspace_id = ? AND current = 1", wsId).map((r) => [r.kpi_id, r]));

  function statement(k, lang) {
    const p = w(lang), r = engine.compute(k);
    if (k.status === "unknown" || !k.calc) return { text: `${k.name}. ${p.unknown} ${k.ask || ""}`.trim(), number: null };
    const num = r.display ? `${p.gives} ${r.display}.` : p.noNum(r.missing);
    return { text: `${k.name}. ${k.understanding} ${num} ${k.status === "assumed" && k.ask ? k.ask : p.right}`, number: r.display };
  }

  function progress(wsId) {
    const done = latest(wsId), groups = {};
    for (const k of kpis) {
      const g = (groups[k.group] ||= { group: k.group, total: 0, confirmed: 0, corrected: 0, waiting: 0, open: 0 });
      g.total++; const st = done[k.id]?.status;
      if (st === "confirmed") g.confirmed++; else if (st === "corrected") g.corrected++; else if (st === "waiting" || st === "unknown") g.waiting++; else g.open++;
    }
    return Object.values(groups);
  }

  function openKpiSession({ workspaceId, person, role, department, lang = "en-IN" }) {
    const found = store.one("SELECT id FROM sessions WHERE workspace_id = ? AND person = ? AND mode = 'kpi' AND status IN ('open','paused') ORDER BY created_at DESC", workspaceId, person);
    if (found) {
      store.run("UPDATE sessions SET status = 'open', lang = ?, updated_at = ? WHERE id = ?", lang, now(), found.id);
      const s = store.session(found.id), k = byId[s.kpi_queue[s.kpi_pos]];
      return { session: s, say: k ? `${w(lang).back(s.kpi_queue.length - s.kpi_pos)} ${statement(k, lang).text}` : w(lang).done, kpi: k ? brief(k) : null, progress: progress(workspaceId) };
    }
    // The person's own department's KPIs first, then the rest; KPIs already confirmed in this project are skipped.
    const done = latest(workspaceId), dep = String(department || "").toLowerCase();
    const rank = { understood: 0, assumed: 1, unknown: 2 }, ordered = (list) => [...list].sort((a, b) => rank[a.status] - rank[b.status]);
    const queue = [...ordered(kpis.filter((k) => k.owner.toLowerCase() === dep)), ...ordered(kpis.filter((k) => k.owner.toLowerCase() !== dep))].filter((k) => done[k.id]?.status !== "confirmed").map((k) => k.id);
    const id = `S-${store.one("SELECT COUNT(*) n FROM sessions").n + 101}`;
    store.run(`INSERT INTO sessions (id, workspace_id, person, role, department, lang, topic, status, mode, kpi_queue, kpi_pos, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'kpis', 'open', 'kpi', ?, 0, ?, ?)`, id, workspaceId, person, role, department, lang, JSON.stringify(queue), now(), now());
    const s = store.session(id), first = byId[queue[0]];
    return { session: s, say: first ? `${w(lang).intro(company, queue.length)} ${statement(first, lang).text}` : w(lang).done, kpi: first ? brief(first) : null, progress: progress(workspaceId) };
  }
  const brief = (k) => { const r = engine.compute(k); return { id: k.id, name: k.name, group: k.group, understanding: k.understanding, number: r.display, missing: r.missing, status: k.status, ask: k.ask || null, as_of: r.as_of }; };

  function prompt(s, k, num, text) {
    const system = `You are Vaani, checking ${company}'s KPIs with a person by voice. You just told them how you count one KPI and the number you got. Read their reply and say what they meant.
Reply with ONLY this JSON:
{"intent": one of ${JSON.stringify(INTENTS)},
 "note": "<for correction or answer: their definition or correction in their words, short; else empty>",
 "referral": null or {"person": "<name>", "question": "<the exact question to ask them about this KPI>"},
 "explanation": "<only for intent question: a plain one or two sentence explanation of the KPI or term>",
 "ack": "<a very short natural acknowledgement in ${LANG[s.lang] || "English"}, at most 12 words, that restates a correction if there is one>"}
Meaning: "yes", "right", "correct", "that's how we count it" = confirm. Any change to the definition, period, filters or number = correction. Answering a question you asked about the KPI = answer. "I don't know"/"not sure" = dont_know. "Ask X"/"X knows"/"I'll check with X" = delegate. "What do you mean"/"what is..." = question. "Say again"/"repeat" = repeat. "Next"/"skip" = skip. Also pause, readback ("read it back", "where are we"), finish ("that's all for today").
Never invent a definition they did not give.`;
    const user = `KPI: ${k.name} (${k.group}). How Vaani counts it: ${k.understanding} Number: ${num || "not available"}. ${k.ask ? `Vaani asked: ${k.ask}` : ""}
The person (${s.person}, ${s.role}) replies: "${text}"`;
    return { system, user };
  }

  function validate(raw) {
    let v = raw; if (typeof raw === "string") { try { v = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { return null; } }
    if (!v || !INTENTS.includes(v.intent)) return null;
    const str = (x, n) => (typeof x === "string" ? x.trim().slice(0, n) : "");
    return { intent: v.intent, note: str(v.note, 400), referral: v.referral && str(v.referral.person, 80) ? { person: str(v.referral.person, 80), question: str(v.referral.question, 300) } : null, explanation: str(v.explanation, 500), ack: str(v.ack, 160) };
  }

  function readBack(wsId, lang = "en-IN") {
    const p = w(lang), done = latest(wsId), list = Object.values(done);
    const c = list.filter((r) => r.status === "confirmed").length, fixed = list.filter((r) => r.status === "corrected"), wait = list.filter((r) => r.status === "waiting" || r.status === "unknown");
    const left = kpis.length - list.filter((r) => r.status !== "skipped").length;
    const fixText = fixed.length ? ` ${p.fixes}: ${fixed.slice(0, 3).map((r) => `${byId[r.kpi_id].name}, ${r.note}`).join("; ")}.` : "";
    const waitText = wait.length ? ` ${p.waits}: ${wait.slice(0, 3).map((r) => `${byId[r.kpi_id].name}${r.note ? ` (${r.note})` : ""}`).join("; ")}.` : "";
    return { text: `${p.sofar(c, fixed.length, wait.length, left)}${fixText}${waitText}`, progress: progress(wsId) };
  }

  async function submit({ sessionId, turnId, text }) {
    const seen = store.one("SELECT result FROM turns WHERE id = ?", turnId);
    if (seen) return { ...JSON.parse(seen.result), repeated: true };
    const s = store.session(sessionId), p = w(s.lang), k = byId[s.kpi_queue[s.kpi_pos]];
    if (!k) return { say: p.done, status: "finished", progress: progress(s.workspace_id) };
    const st = statement(k, s.lang), t0 = Date.now();
    let raw = null, err = null;
    try { raw = await model(prompt(s, k, st.number, text)); } catch (e) { err = e.message; }
    const v = validate(raw);
    if (!v) return { say: "Sorry, I didn't catch that. Could you say it again?", intent: "unclear", error: err, kpi: brief(k), progress: progress(s.workspace_id), ms: Date.now() - t0 };
    return store.tx(() => {
      store.run("INSERT INTO turns (id, session_id, at, speaker, text, intent) VALUES (?, ?, ?, ?, ?, ?)", turnId, s.id, now(), s.person, text, v.intent);
      const record = (status, note) => {
        store.run("UPDATE kpi_reviews SET current = 0 WHERE workspace_id = ? AND kpi_id = ? AND current = 1", s.workspace_id, k.id);
        store.run("INSERT INTO kpi_reviews (workspace_id, kpi_id, status, understanding, number, as_of, note, author, source_turn, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          s.workspace_id, k.id, status, k.understanding, st.number, engine.asOf, note || null, s.person, turnId, now());
      };
      let lead = "", advance = true, status = "open", repeatSame = false, gap = null;
      if (v.intent === "confirm") { record("confirmed"); lead = v.ack || p.confirmed; }
      else if (v.intent === "correction" || v.intent === "answer") { record("corrected", v.note || text); lead = `${v.ack ? v.ack + " " : ""}${p.corrected}`; }
      else if (v.intent === "dont_know") { record("unknown", k.ask || null); lead = p.open; }
      else if (v.intent === "delegate") {
        const q = v.referral?.question || `${k.name}: ${k.ask || `is this how it is counted? ${k.understanding}`}`;
        record("waiting", v.referral ? `${v.referral.person}: ${q}` : q);
        if (!store.one("SELECT n FROM gaps WHERE workspace_id = ? AND field = ? AND status = 'open' AND lower(IFNULL(owner_name,'')) = lower(?)", s.workspace_id, `kpi:${k.id}`, v.referral?.person || ""))
          store.run("INSERT INTO gaps (workspace_id, field, reason, owner_name, question, status, source_turn, created_at) VALUES (?, ?, 'referred', ?, ?, 'open', ?, ?)", s.workspace_id, `kpi:${k.id}`, v.referral?.person || null, q, turnId, now());
        gap = { owner: v.referral?.person || null, question: q };
        lead = v.referral ? p.ask(v.referral.person) : p.open;
      }
      else if (v.intent === "skip") { record("skipped"); lead = p.skipped; }
      else if (v.intent === "question") { lead = v.explanation; advance = false; repeatSame = true; }
      else if (v.intent === "repeat") { advance = false; repeatSame = true; }
      else if (v.intent === "pause") { advance = false; status = "paused"; lead = p.saved; }
      else if (v.intent === "readback" || v.intent === "finish") { advance = false; lead = readBack(s.workspace_id, s.lang).text; if (v.intent === "finish") status = "finished"; else repeatSame = true; }
      const pos = s.kpi_pos + (advance ? 1 : 0), next = byId[s.kpi_queue[pos]];
      if (!next && status === "open") status = "finished";
      store.run("UPDATE sessions SET kpi_pos = ?, status = ?, updated_at = ? WHERE id = ?", pos, status, now(), s.id);
      const following = status === "open" ? (repeatSame ? st.text : next ? statement(next, s.lang).text : "") : "";
      const say = [lead, following, !next && advance ? p.done : ""].filter(Boolean).join(" ");
      const out = { say, intent: v.intent, kpi: next && status === "open" ? brief(repeatSame ? k : next) : null, reviewed: { id: k.id, name: k.name, intent: v.intent, note: v.note }, gap, status, progress: progress(s.workspace_id), left: s.kpi_queue.length - pos, ms: Date.now() - t0 };
      store.run("UPDATE turns SET result = ? WHERE id = ?", JSON.stringify(out), turnId);
      return out;
    });
  }

  return { openKpiSession, submit, readBack, progress, latest, statement, count: kpis.length };
}
