// Needs you: the questions Voice to Tick's agents ask about tasks given from Vaani, listed and answered by tap or
// by voice. Runs Vaani's own code (app/needs.js, and the screen's needs.js in a sandbox with a stand-in screen)
// against a stand-in Voice to Tick server over real HTTP, so it needs no Voice to Tick. If the Voice to Tick demo
// is running on this Mac, the last check also reads its real answer.
// Usage: node test/needs-test.js
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const needs = require("../app/needs.js");
const words = require("../app/renderer/needs-words.js");
let pass = 0, fail = 0, skipped = "";
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };

// ---------- a stand-in Voice to Tick server: the routes Vaani uses, with the same shapes and messages ----------
const ID = { date: "11111111-1111-4111-8111-111111111111", declined: "22222222-2222-4222-8222-222222222222", owner: "33333333-3333-4333-8333-333333333333", mailbox: "44444444-4444-4444-8444-444444444444" };
const fixtures = () => [
  { id: ID.date, agent: "reader", agentName: "Reader", kind: "new_date", taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", taskTitle: "Paint the shop front",
    question: 'Ravi asks to move "Paint the shop front" from Fri 4 Dec to Mon 7 Dec. Accept?', detail: "The paint arrives on Saturday.",
    options: [{ key: "accept", label: "Accept Mon 7 Dec" }, { key: "keep", label: "Keep Fri 4 Dec" }], forName: "", createdAt: "2026-11-28T09:00:00Z",
    said: { accept: "Paint the shop front is now due Mon 7 Dec.", keep: "Paint the shop front stays due Fri 4 Dec." } },
  { id: ID.declined, agent: "reader", agentName: "Reader", kind: "declined", taskId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", taskTitle: "Check dealer G17 stock",
    question: 'Ravi says they can\'t take "Check dealer G17 stock". Give it to someone else?', detail: "On leave next week. Priya: 2 open this week. Arjun: 5 open this week",
    options: [{ key: "assign-p", label: "Give it to Priya" }, { key: "assign-a", label: "Give it to Arjun" }, { key: "keep", label: "Keep it with Ravi" }], forName: "", createdAt: "2026-11-28T09:01:00Z",
    said: { "assign-p": "Check dealer G17 stock is now Priya's. The Dispatcher asks them to confirm it.", "assign-a": "Check dealer G17 stock is now Arjun's. The Dispatcher asks them to confirm it.", keep: "Marked as read." } },
  { id: ID.owner, agent: "dispatcher", agentName: "Dispatcher", kind: "owner", taskId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", taskTitle: "Call the Chennai dealer",
    question: 'Who should do "Call the Chennai dealer"?', detail: "Priya: handles Chennai dealers. Arjun: sales, South",
    options: [{ key: "assign-p", label: "Priya" }, { key: "assign-a", label: "Arjun" }, { key: "keep", label: "Leave it for now" }], forName: "", createdAt: "2026-11-28T09:02:00Z",
    said: { "assign-p": "Call the Chennai dealer is now Priya's. The Dispatcher asks them to confirm it.", "assign-a": "Call the Chennai dealer is now Arjun's. The Dispatcher asks them to confirm it.", keep: "Left as it is." } },
  { id: ID.mailbox, agent: "dispatcher", agentName: "Dispatcher", kind: "mailbox", taskId: null, taskTitle: "",
    question: 'Nobody has emailed the owners of 2 tasks you gave, such as "Paint the shop front". Connect your mailbox?',
    detail: "Open Voice to Tick in a browser, go to Account and connect your Outlook or Gmail once. From then on your tasks go out from your own address, and replies are read for you.",
    options: [{ key: "ok", label: "Okay" }], forName: "", createdAt: "2026-11-28T09:03:00Z", said: { ok: "Left as it is." } },
  // Malformed: no answers, and an id that is not one. Vaani leaves both out.
  { id: "55555555-5555-4555-8555-555555555555", kind: "owner", question: "A question with no answers", options: [] },
  { id: "../../v1/admin", kind: "owner", question: "A bad id", options: [{ key: "a", label: "A" }] },
];
const vtt = { open: fixtures(), seen: [], list: "ok", answer: "ok" };
const reset = () => { vtt.open = fixtures(); vtt.seen = []; vtt.list = "ok"; vtt.answer = "ok"; };
const send = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
let elsewhereHits = 0;
const elsewhere = http.createServer((_q, res) => { elsewhereHits++; send(res, 200, { decisions: [] }); });
await new Promise((r) => elsewhere.listen(0, "127.0.0.1", r));
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => { raw += d; });
  req.on("end", () => {
    vtt.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers["content-type"], body: raw });
    if (req.headers.authorization !== "Bearer good") return send(res, 401, { error: "Your session has ended. Sign in again." });
    if (req.method === "GET" && req.url === "/v1/decisions") {
      if (vtt.list === "old") return send(res, 403, { error: "Use the Voice to Tick console in a browser for this." });
      if (vtt.list === "missing") return send(res, 404, { error: "Route GET:/v1/decisions not found" });
      if (vtt.list === "boom") return send(res, 500, { error: "Internal Server Error" });
      if (vtt.list === "garbage") return send(res, 200, "<html>Sign in</html>", { "content-type": "text/html" });
      if (vtt.list === "redirect") return send(res, 302, "", { location: `http://127.0.0.1:${elsewhere.address().port}/v1/decisions` });
      return send(res, 200, { decisions: vtt.open.map(({ said, ...d }) => d) });
    }
    const m = /^\/v1\/decisions\/([^/]+)$/.exec(req.url);
    if (req.method === "POST" && m) {
      if (vtt.answer === "boom") return send(res, 500, { error: "Internal Server Error" });
      if (vtt.answer === "busy") return send(res, 429, { error: "Rate limit exceeded" });
      const d = vtt.open.find((x) => x.id === m[1]);
      if (!d) return send(res, 404, { error: "That question is not there any more." });
      let option; try { ({ option } = JSON.parse(raw)); } catch {}
      if (!d.options.some((o) => o.key === option)) return send(res, 400, { error: "That is not one of the answers." });
      vtt.open = vtt.open.filter((x) => x !== d);
      return send(res, 200, { said: d.said[option] });
    }
    send(res, 404, { error: "Not found" });
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const auth = { url: BASE, token: "good" };
const closed = http.createServer(); await new Promise((r) => closed.listen(0, "127.0.0.1", r));
const DOWN = `http://127.0.0.1:${closed.address().port}`; await new Promise((r) => closed.close(r));

// ---------- not connected: nothing is asked, nothing shows ----------
reset();
for (const a of [null, undefined, { url: "", token: "" }, { url: BASE, token: "" }]) {
  const r = await needs.list(a);
  check(`Not signed in to Voice to Tick (${JSON.stringify(a)}): not connected, no questions, no error`, r.connected === false && r.items.length === 0 && !r.error);
}
check("Not signed in: Voice to Tick is never called", vtt.seen.length === 0, `${vtt.seen.length} calls`);
const notIn = await needs.answer(null, ID.date, "accept");
check("Not signed in: an answer is refused in plain words", notIn.ok === false && /not connected.*Settings/i.test(notIn.error), notIn.error);
check("Not signed in: no mailbox link", needs.accountUrl(undefined) === null && needs.accountUrl("") === null);

// ---------- listing ----------
reset();
const L = await needs.list(auth);
check("Lists the open questions for the signed-in person", L.connected === true && L.items.length === 4 && !L.error, `${L.items.length} questions`);
check("Asks GET /v1/decisions with the Voice to Tick sign-in as a Bearer token", vtt.seen[0]?.method === "GET" && vtt.seen[0]?.url === "/v1/decisions" && vtt.seen[0]?.auth === "Bearer good");
check("Questions with no answers, or with a bad id, are left out", !L.items.some((i) => /no answers|bad id/i.test(i.question)));
check("The mailbox reminder comes first", L.items[0]?.kind === "mailbox", L.items.map((i) => i.kind).join(", "));
const date = L.items.find((i) => i.id === ID.date);
check("Each question keeps its agent, task, question, detail and answers", date?.agent === "Reader" && date.taskTitle === "Paint the shop front" && /Accept\?$/.test(date.question)
  && date.detail === "The paint arrives on Saturday." && date.options.map((o) => o.label).join("|") === "Accept Mon 7 Dec|Keep Fri 4 Dec");
check("Only what the screen needs crosses over: no token, no internal fields", !JSON.stringify(L).includes("good") && !("said" in date));

// ---------- answering ----------
vtt.seen = [];
const A = await needs.answer(auth, ID.date, "accept");
check("Answering returns Voice to Tick's sentence", A.ok === true && A.said === "Paint the shop front is now due Mon 7 Dec.", A.said || A.error);
const post = vtt.seen[0] || {};
check("Answers with POST /v1/decisions/:id, body { option } and the Bearer token", post.method === "POST" && post.url === `/v1/decisions/${ID.date}` && post.body === '{"option":"accept"}'
  && post.auth === "Bearer good" && /application\/json/.test(post.type || ""), `${post.method} ${post.url} ${post.body}`);
const L2 = await needs.list(auth);
check("After answering, the refreshed list no longer has it", L2.items.length === 3 && !L2.items.some((i) => i.id === ID.date));
vtt.seen = [];
const again = await needs.answer(auth, ID.date, "accept");
check("The same answer is not sent twice", again.ok === false && vtt.seen.length === 0, again.error);
const unseen = await needs.answer(auth, "99999999-9999-4999-8999-999999999999", "keep");
const badKey = await needs.answer(auth, ID.declined, "assign-everyone");
const badId = await needs.answer(auth, "../../v1/admin", "a");
check("Only questions and answers the person was shown are sent; anything else never leaves Vaani", !unseen.ok && !badKey.ok && !badId.ok && vtt.seen.length === 0);
const owner = await needs.answer(auth, ID.owner, "keep");
check("The last answer leaves things as they are", owner.ok && owner.said === "Left as it is.", owner.said);

// ---------- the mailbox case ----------
const mail = L2.items.find((i) => i.kind === "mailbox");
check("Mailbox: told that nobody is emailing the owners, with one answer", /Nobody has emailed the owners/.test(mail?.question) && mail.options.length === 1 && mail.options[0].label === "Okay");
check("Mailbox: the link is the Voice to Tick server's Account page", needs.accountUrl(BASE) === `${BASE}/account` && needs.accountUrl("https://tasks.example.com/") === "https://tasks.example.com/account"
  && needs.accountUrl("https://example.com/vtt/") === "https://example.com/vtt/account");
check("Mailbox: no link from a bad saved address", ["javascript:alert(1)", "file:///etc/passwd", "https://me:secret@tasks.example.com", "https://tasks.example.com/?next=evil", "not a url"].every((u) => needs.accountUrl(u) === null));
const ok = await needs.answer(auth, ID.mailbox, "ok");
check("Mailbox: saying okay puts the reminder away", ok.ok && ok.said === "Left as it is.");

// ---------- an older Voice to Tick, and server errors ----------
for (const [mode, what] of [["old", "keeps questions to its console (403)"], ["missing", "has no questions route (404)"]]) {
  reset(); vtt.list = mode;
  const r = await needs.list(auth);
  check(`A Voice to Tick that ${what}: nothing shows and nothing errors`, r.connected && r.available === false && r.items.length === 0 && !r.error);
}
const errs = [
  ["boom", auth, /had a problem just now/, "Server error (500)"],
  ["garbage", auth, /does not understand/, "A page instead of an answer"],
  ["ok", { url: BASE, token: "old-token-123" }, /sign-in has expired.*Settings/, "Sign-in expired (401)"],
  ["ok", { url: DOWN, token: "good" }, /Could not reach Voice to Tick/, "Server down"],
  ["ok", { url: "ftp://tasks.example.com", token: "good" }, /address saved in Settings is not valid/, "A bad saved address"],
];
for (const [mode, a, msg, what] of errs) {
  reset(); vtt.list = mode;
  const r = await needs.list(a);
  check(`${what}: no questions, a plain message`, r.connected && r.items.length === 0 && msg.test(r.error || "") && !String(r.error).includes(a.token), r.error);
}
reset(); vtt.list = "redirect"; elsewhereHits = 0;
const red = await needs.list(auth);
check("A redirect is not followed: the token never goes to another server", red.items.length === 0 && !!red.error && elsewhereHits === 0, red.error);
reset(); await needs.list(auth);
for (const [mode, msg, what] of [["boom", /had a problem just now/, "Answering when the server fails (500)"], ["busy", /Wait a moment/, "Answering too fast (429)"]]) {
  vtt.answer = mode;
  const r = await needs.answer(auth, ID.declined, "keep");
  check(`${what}: not saved, a plain message`, r.ok === false && msg.test(r.error), r.error);
}
vtt.answer = "ok"; vtt.open = vtt.open.filter((d) => d.id !== ID.declined); // settled another way meanwhile
const gone = await needs.answer(auth, ID.declined, "keep");
check("A question settled meanwhile: Voice to Tick's own words are shown", gone.ok === false && gone.error === "That question is not there any more.", gone.error);
await needs.list(auth);
const down = await needs.answer({ url: DOWN, token: "good" }, ID.owner, "keep");
check("Answering when Voice to Tick cannot be reached: says it may not be saved", down.ok === false && /may not have been saved/.test(down.error), down.error);

// ---------- words: what the person says ----------
for (const s of ["What needs me?", "what needs me", "Okay, what needs me", "what's waiting for me", "Is there anything waiting for me?", "anything need my decision", "Needs you", "show me my questions", "Anything for me?", "मेरे लिए क्या है?"])
  check(`"${s}" asks for the questions`, words.wantsNeeds(s));
for (const s of ["Which branch needs my attention?", "What needs my attention in Chennai?", "How are sales today?", "What does Ravi need?", "Give Ravi the two biggest ones by Friday", ""])
  check(`"${s}" stays an ordinary question`, !words.wantsNeeds(s));
const O = (id) => fixtures().find((d) => d.id === id).options;
const heard = (s, id) => { const h = words.heardChoice(s, O(id)); return h ? h.key || Object.keys(h)[0] : null; };
const cases = [
  ["yes", ID.date, "accept"], ["no", ID.date, "keep"], ["Accept", ID.date, "accept"], ["keep the old date", ID.date, "keep"], ["Monday", ID.date, "accept"],
  ["first", ID.date, "accept"], ["the second one", ID.date, "keep"], ["don't accept", ID.date, "keep"], ["December", ID.date, null], ["yes no", ID.date, null], ["blue", ID.date, null],
  ["Priya", ID.declined, "assign-p"], ["give it to Arjun", ID.declined, "assign-a"], ["no, give it to Arjun", ID.declined, "assign-a"], ["yes", ID.declined, "assign-p"],
  ["no", ID.declined, "keep"], ["no one", ID.declined, "keep"], ["Ravi", ID.declined, "keep"], ["do not give it to Priya", ID.declined, null], ["third", ID.declined, "keep"],
  ["Arjun", ID.owner, "assign-a"], ["leave it", ID.owner, "keep"], ["option two", ID.owner, "assign-a"], ["last", ID.owner, "keep"],
  ["okay", ID.mailbox, "ok"], ["yes", ID.mailbox, "ok"], ["no", ID.mailbox, "ok"],
  ["next", ID.date, "skip"], ["okay, next", ID.date, "skip"], ["skip it", ID.owner, "skip"], ["not now", ID.date, "skip"], ["stop", ID.date, "stop"], ["say that again", ID.date, "again"],
  ["हाँ", ID.date, "accept"], ["नहीं", ID.date, "keep"], ["दूसरा", ID.owner, "assign-a"], ["अगला", ID.date, "skip"],
];
for (const [s, id, want] of cases) { const got = heard(s, id); check(`"${s}" → ${want ?? "unclear, ask again"}`, got === want, `got ${got}`); }
check("An answer whose label is said in full wins over skipping (\"Not now\" on a send question)", words.heardChoice("not now", [{ key: "send", label: "Send it" }, { key: "skip", label: "Not now" }])?.key === "skip");
const first = words.readOut(fixtures()[0], { first: true, left: 3 });
check("Reading out: how many, the question, the detail and the answers", /^3 things need you\. First:/.test(first) && first.includes("Accept?") && first.includes("The paint arrives on Saturday.")
  && /Say yes for “Accept Mon 7 Dec”, or no for “Keep Fri 4 Dec”\. Or say next\./.test(first), first);
const mailOut = words.readOut(fixtures()[3]);
check("Reading out the mailbox reminder points at the button on the screen", /^Next:/.test(mailOut) && /button to connect it is on your screen/.test(mailOut) && /Say “Okay”, or next/.test(mailOut));
check("Reading out three answers names them all", /Say “Give it to Priya”, “Give it to Arjun”, or no for “Keep it with Ravi”/.test(words.readOut(fixtures()[1])));
check("A long detail is left for the screen", !words.readOut({ ...fixtures()[0], detail: "x".repeat(300) }).includes("xxxx"));

// ---------- the screen: the Needs you card and the voice flow, run in a sandbox with a stand-in screen ----------
function screen() {
  const ids = {};
  const node = (tag) => ({ tag, id: "", className: "", textContent: "", hidden: false, disabled: false, children: [], onclick: null, listeners: {},
    append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = k; }, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    classList: { add() {}, remove() {} }, scrollIntoView() {},
    querySelectorAll() { const out = []; const walk = (n) => { for (const c of n.children) { if (c.tag === "button") out.push(c); walk(c); } }; walk(this); return out; } });
  const ui = { spoken: [], toasts: [], listens: 0, states: [], auth: { ...auth } };
  const ctx = vm.createContext({
    console, setInterval: () => 0, addEventListener() {},
    $: (id) => (id === "needsslot" && !ids[id] ? null : (ids[id] ||= Object.assign(node("div"), { id }))),
    el: (tag, cls, text) => Object.assign(node(tag), { className: cls || "", textContent: text == null ? "" : String(text) }),
    toast: (t) => ui.toasts.push(t), speak: async (t) => { ui.spoken.push(t); }, setState: (t) => ui.states.push(t), listen: () => { ui.listens++; },
    showHome: async () => {}, person: { id: "owner" }, speakOn: true, conversation: true, listening: false, busy: false, lang: "en-IN", SAY_IT: { "en-IN": "Tap the microphone and just talk" },
    vaani: { needsList: () => needs.list(ui.auth), needsAnswer: (id, option) => needs.answer(ui.auth, id, option), needsAccount: async () => !!needs.accountUrl(ui.auth?.url) },
  });
  ctx.window = ctx;
  for (const f of ["app/renderer/needs-words.js", "app/renderer/needs.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  ui.ids = ids; ui.ctx = ctx; ui.voice = () => vm.runInContext("needsVoice", ctx);
  ui.text = (n) => [n.textContent, ...n.children.map(ui.text)].join(" ");
  return ui;
}
reset();
let S = screen();
S.ids.needsslot = S.ctx.el("div"); // the home screen is showing
await S.ctx.needsRefresh();
const card = S.ids.needsslot.children[0];
check("Screen: a Needs you card with the four questions shows on the home screen", !!card && card.children.filter((c) => /^need/.test(c.className)).length === 4);
check("Screen: the header button shows how many", S.ids.needsbtn.hidden === false && S.ids.needsbtn.title === "Needs you · 4" && S.ids.needscount.textContent === "4");
const rows = card.children.filter((c) => /^need/.test(c.className));
const btnLabels = (row) => row.children.find((c) => c.className === "needbtns").children.map((b) => b.textContent);
check("Screen: one button per answer, the mailbox one with Connect my mailbox first", btnLabels(rows[0]).join("|") === "Connect my mailbox|Okay" && btnLabels(rows[1]).join("|") === "Accept Mon 7 Dec|Keep Fri 4 Dec"
  && btnLabels(rows[2]).length === 3, rows.map((r) => btnLabels(r).join("/")).join(" ; "));
check("Screen: the question and its detail are shown as text", ui_has(rows[1], 'Ravi asks to move "Paint the shop front"') && ui_has(rows[1], "The paint arrives on Saturday."));
function ui_has(n, s) { return S.text(n).includes(s); }
await rows[1].children.find((c) => c.className === "needbtns").children[0].onclick(); // tap "Accept Mon 7 Dec"
const card2 = S.ids.needsslot.children[0];
check("Screen: tapping an answer shows Voice to Tick's sentence, speaks it and refreshes", card2.children.some((c) => c.className === "said" && c.textContent === "Paint the shop front is now due Mon 7 Dec.")
  && S.spoken.includes("Paint the shop front is now due Mon 7 Dec.") && S.ids.needsbtn.title === "Needs you · 3");
check("Screen: no HTML is ever built from Voice to Tick's text", !/innerHTML|insertAdjacentHTML|outerHTML/.test(fs.readFileSync(path.join(ROOT, "app/renderer/needs.js"), "utf8")));

// By voice, one by one.
reset(); S = screen();
const say = async (s) => { S.spoken.length = 0; const r = await S.ctx.needsHeard(s); return { handled: r, said: S.spoken.join(" ") }; };
let t = await say("What needs me?");
check("Voice: \"what needs me\" reads the first question, with how many there are", t.handled && /^4 things need you\. First: Nobody has emailed the owners/.test(t.said), t.said.slice(0, 90));
check("Voice: in a conversation it listens again once it has finished speaking", S.listens === 1);
t = await say("next");
check("Voice: \"next\" skips to the next question without answering", t.handled && /^Next: Ravi asks to move/.test(t.said) && !vtt.seen.some((x) => x.method === "POST"), t.said.slice(0, 60));
t = await say("yes");
check("Voice: \"yes\" takes the first answer, says Voice to Tick's sentence, then reads the next", /^Paint the shop front is now due Mon 7 Dec\. Next: Ravi says they can't take/.test(t.said)
  && vtt.seen.some((x) => x.method === "POST" && x.body === '{"option":"accept"}'), t.said.slice(0, 90));
t = await say("Arjun");
check("Voice: a name takes that person's answer", /^Check dealer G17 stock is now Arjun's/.test(t.said) && vtt.seen.some((x) => x.url === `/v1/decisions/${ID.declined}` && x.body === '{"option":"assign-a"}'), t.said.slice(0, 60));
const posts = vtt.seen.filter((x) => x.method === "POST").length;
t = await say("blue");
check("Voice: something unclear is asked again, and nothing is sent", /^Sorry, I didn't catch that\. Say “Priya”, “Arjun”, or no for “Leave it for now”/.test(t.said) && vtt.seen.filter((x) => x.method === "POST").length === posts, t.said.slice(0, 80));
t = await say("say that again");
check("Voice: \"again\" reads the same question again", /Who should do "Call the Chennai dealer"\?/.test(t.said));
t = await say("no");
check("Voice: \"no\" takes the last answer, which leaves things as they are; then it says what is left", /^Left as it is\. That's all for now\. The one you skipped stays on your home screen\.$/.test(t.said)
  && vtt.seen.some((x) => x.url === `/v1/decisions/${ID.owner}` && x.body === '{"option":"keep"}') && S.voice() === null, t.said);
t = await say("yes");
check("Voice: after that, \"yes\" is an ordinary question again", t.handled === false);
await say("what needs me");
t = await say("How is Chennai doing against its target this month?");
check("Voice: a whole new question while reading goes to the assistant as usual", t.handled === false && S.voice() === null);
await say("what needs me"); vm.runInContext("needsVoice.until = 0", S.ctx);
t = await say("yes");
check("Voice: \"yes\" minutes after a question was read does not answer it", t.handled === false && S.voice() === null);
await say("what needs me");
t = await say("stop");
check("Voice: \"stop\" ends the reading", /rest stay on your home screen/.test(t.said) && S.voice() === null);
vtt.open = []; t = await say("what needs me");
check("Voice: with nothing open it says so", t.handled && t.said === "Nothing needs you right now.");
reset(); vtt.list = "boom"; t = await say("what needs me");
check("Voice: a server error is said in plain words", t.handled && /had a problem just now/.test(t.said));
reset(); S = screen(); S.ctx.speakOn = false; t = await say("what needs me");
check("Voice with speech off: the question is shown, not spoken", t.handled && t.said === "" && /4 things need you/.test(S.toasts.join(" ")));

// Without Voice to Tick, or with an older one: nothing appears and the words go to the assistant as before.
reset(); S = screen(); S.auth = null; S.ids.needsslot = S.ctx.el("div");
t = await say("What needs me?");
await S.ctx.needsRefresh();
check("Without Voice to Tick: \"what needs me\" is an ordinary question, nothing is shown and Voice to Tick is never called",
  t.handled === false && S.ids.needsbtn.hidden === true && S.ids.needsslot.children.length === 0 && S.ids.needsnote.hidden === true && vtt.seen.length === 0);
reset(); vtt.list = "old"; S = screen(); S.ids.needsslot = S.ctx.el("div");
t = await say("What needs me?");
check("With an older Voice to Tick: nothing is shown on the home screen, Settings says it is not offered yet",
  t.handled === false && S.ids.needsbtn.hidden === true && S.ids.needsslot.children.length === 0 && S.ids.needsnote.hidden === false);

// ---------- wiring: the token stays in the main process; the mailbox address comes from the saved sign-in ----------
const main = fs.readFileSync(path.join(ROOT, "app/main.js"), "utf8"), pre = fs.readFileSync(path.join(ROOT, "app/preload.js"), "utf8"), html = fs.readFileSync(path.join(ROOT, "app/renderer/index.html"), "utf8");
check("Wiring: the screen can list, answer and open the mailbox page, and nothing else", /needsList: \(\) => ipcRenderer\.invoke\("needs:list"\)/.test(pre) && /needsAnswer: \(id, option\)/.test(pre) && /needsAccount: \(\) => ipcRenderer\.invoke\("needs:account"\)/.test(pre));
check("Wiring: the main process uses the saved Voice to Tick sign-in, and the mailbox page takes no address from the screen",
  /needs\.list\(vttAuth\(\)\)/.test(main) && /needs\.answer\(vttAuth\(\), id, option\)/.test(main) && /"needs:account", \(\) =>.*needs\.accountUrl\(vttAuth\(\)\?\.url\)/.test(main));
check("Wiring: signing out of Voice to Tick forgets the questions shown", /"vtt:signout".*needs\.forget\(\)/.test(main));
check("Wiring: the screen loads the words, then the card, after renderer.js; the header button starts hidden",
  html.indexOf('src="renderer.js"') < html.indexOf('src="needs-words.js"') && html.indexOf('src="needs-words.js"') < html.indexOf('src="needs.js"') && /id="needsbtn"[^>]*hidden/.test(html) && /id="needsnote" hidden/.test(html));

// ---------- the real Voice to Tick demo, if it is running on this Mac ----------
try {
  const LIVE = process.env.VTT_URL || "http://127.0.0.1:8787";
  const login = JSON.parse(fs.readFileSync(path.join(os.homedir(), "Documents/claude/Minutes/.demo/login.json"), "utf8")); // the demo's own test login
  const s = await (await fetch(LIVE + "/v1/auth/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: login.email, password: login.password, deviceName: "Vaani test" }), signal: AbortSignal.timeout(5000) })).json();
  const r = await needs.list({ url: LIVE, token: s.token });
  if (r.available === false) skipped = "live check skipped: the running Voice to Tick demo does not offer its questions to Vaani yet; restart it from the current source";
  else check("The running Voice to Tick demo answers in the shape Vaani reads", r.connected && Array.isArray(r.items) && !r.error, r.error || `${r.items.length} open questions`);
} catch { skipped = "live check skipped: no Voice to Tick demo running on this Mac"; }

server.close(); elsewhere.close();
if (skipped) console.log(`SKIP  ${skipped}`);
console.log(`\n${pass} passed, ${fail} failed${skipped ? ` (${skipped.split(":")[0]})` : ""}`);
process.exit(fail ? 1 : 0);
