// Today: on the home screen, before anyone asks, what needs this person's action today, what to keep an eye on
// and what is going well, from their own numbers. Each finding opens a question ("Tell me more") or is marked
// Done / Not useful, followed up ("check this again in 3 days") or assigned to a colleague as a Voice to Tick task;
// those two go through the Sales department agent and its rules. "Read it to me" speaks the whole screen, and it plays by itself at the first sign-in each day.
// Uses $, el, toast, ask, showTranscript, gender, speakOn and person from renderer.js.
let todayNow = null, todayFor = null, todayReading = false;

async function todayLoad(force) {
  if (!force && todayNow && todayFor === person.id) return todayNow;
  const who = person.id;
  try { todayNow = await window.vaani.today(who); } catch { todayNow = { error: "Today could not be worked out." }; }
  todayFor = who;
  return todayNow;
}
async function todayPaint(force) {
  const slot = $("todayslot"); if (!slot) return;
  if (force || todayFor !== person.id || !todayNow) slot.replaceChildren(todayWaiting());
  const t = await todayLoad(force);
  if ($("todayslot") === slot) slot.replaceChildren(todayCard(t));
}
function todayWaiting() { const c = el("div", "card today"); c.append(el("span", "eyebrow", "Today"), el("p", "say", "Looking through your numbers for what needs you today…")); return c; }

function todayCard(t) {
  const c = el("div", "card today");
  const head = el("div", "wallhead");
  head.append(el("span", "eyebrow", t.as_of ? `Today · data up to ${new Date(t.as_of).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "Today"));
  if (t.action?.length || t.watch?.length || t.good?.length) {
    const read = el("button", "ghost", todayReading ? "Stop" : "▶ Read it to me");
    read.onclick = () => (todayReading ? todayStop() : todayRead());
    head.append(read);
  }
  c.append(head);
  if (t.error || t.unsupported) { c.append(el("p", "say", t.error || t.unsupported)); return c; }
  if (t.headline) c.append(el("div", "todayline", t.headline.text));
  c.append(todayGroup("action", "Action today", "●", t.action, "Nothing needs your action today."));
  if (t.watch.length) c.append(todayGroup("watch", "Keep an eye on", "▲", t.watch));
  if (t.good.length) c.append(todayGroup("good", "Going well", "✓", t.good));
  const how = el("details", "todayhow"); how.append(el("summary", "", "How Vaani worked this out"), el("p", "fine2", t.how || ""));
  c.append(how);
  return c;
}
function todayGroup(tone, label, mark, items, empty) {
  const g = el("section", `tgroup ${tone}`);
  g.append(el("h3", "", label));
  if (!items.length) { g.append(el("p", "fine2", empty)); return g; }
  for (const f of items) {
    const row = el("div", "titem");
    const icon = el("span", "tmark", mark); icon.setAttribute("aria-hidden", "true");
    const body = el("div", "tbody");
    body.append(el("b", "", f.title), el("p", "", f.detail), el("p", "fine2", f.how));
    const fu = todayNow?.follow?.[f.id];
    if (fu) body.append(todayBadge(fu));
    const acts = el("div", "tacts");
    const more = el("button", "ghost", "Tell me more"); more.onclick = () => { showTranscript(f.ask, ""); ask(f.ask); };
    acts.append(more);
    if (tone !== "good") {
      const follow = el("button", "ghost", fu?.recheck_at ? "Change follow-up" : "Follow up"); follow.onclick = () => todayFollowMenu(f, body, follow);
      const give = el("button", "ghost", "Assign"); give.onclick = () => todayAssignForm(f, body, give);
      acts.append(follow, give);
    }
    if (tone === "action") { const done = el("button", "ghost", "Done"); done.onclick = () => todayMark(f, "done"); acts.append(done); }
    if (tone !== "good") { const no = el("button", "ghost", "Not useful"); no.onclick = () => todayMark(f, "not_useful"); acts.append(no); }
    body.append(acts);
    row.append(icon, body); g.append(row);
  }
  return g;
}
async function todayMark(f, how) {
  await window.vaani.todayMark(person.id, f.id, how, f.title);
  toast(how === "done" ? "Marked done. Hidden for a week." : "Got it. Vaani will show this less.");
  todayPaint(true);
}

// ---------- follow up and assign ----------
const shortDate = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
function todayBadge(fu) {
  const b = el("div", "tbadges");
  if (fu.due_now) b.append(el("span", "tbadge due", "Follow-up due today: have a look"));
  else if (fu.recheck_at) b.append(el("span", "tbadge", `Following up · Vaani checks again on ${shortDate(fu.recheck_at)}`));
  if (fu.task) b.append(el("span", "tbadge task", `Assigned to ${fu.task.owner} · due ${shortDate(fu.task.due + "T12:00:00+05:30")}`));
  return b;
}
// Only one small panel open at a time, under the finding it belongs to.
function todayPanel(body, anchor) {
  const open = document.querySelector(".tpanel"); const same = open && open.dataset.for === anchor.textContent && open.parentElement === body;
  open?.remove(); if (same) return null;
  const p = el("div", "tpanel"); p.dataset.for = anchor.textContent; body.append(p); return p;
}
function todayFollowMenu(f, body, anchor) {
  const p = todayPanel(body, anchor); if (!p) return;
  p.append(el("span", "fine2", "Vaani checks this again and reminds you on:"));
  const row = el("div", "tacts");
  for (const [days, label] of [[1, "Tomorrow"], [3, "In 3 days"], [7, "In a week"], [14, "In 2 weeks"]]) {
    const b = el("button", "ghost", label);
    b.onclick = async () => {
      b.disabled = true;
      const r = await window.vaani.todayFollowUp(person.id, todayPlain(f), days);
      if (!r.ok) { toast(r.error || "The follow-up could not be set."); b.disabled = false; return; }
      toast(`Done. Vaani will check this again on ${shortDate(r.recheck_at)}.`);
      todayPaint(true);
    };
    row.append(b);
  }
  p.append(row);
}
async function todayAssignForm(f, body, anchor) {
  const p = todayPanel(body, anchor); if (!p) return;
  p.append(el("span", "fine2", "Looking up people in Voice to Tick…"));
  const r = await window.vaani.todayPeople();
  if (!p.isConnected) return;
  p.replaceChildren();
  if (!r.connected) { p.append(el("span", "fine2", "To hand this to a colleague, sign in to Voice to Tick under Settings.")); return; }
  if (!r.people.length) { p.append(el("span", "fine2", r.error || "Nobody is on the Voice to Tick board yet.")); return; }
  const who = el("select"); who.setAttribute("aria-label", "Who should do it");
  who.append(new Option("Who should do it?", ""));
  for (const x of r.people) who.append(new Option(x.title ? `${x.name} · ${x.title}` : x.name, x.id));
  const due = el("input"); due.type = "date"; due.setAttribute("aria-label", "Due date");
  const d = new Date(Date.now() + 3 * 86400000); due.value = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  const note = el("input"); note.type = "text"; note.placeholder = "A note for them (optional)"; note.maxLength = 500;
  const go = el("button", "primary small", "Assign");
  go.onclick = async () => {
    if (!who.value) { who.focus(); toast("Choose who should do it."); return; }
    go.disabled = true;
    const name = r.people.find((x) => x.id === who.value)?.name || "";
    const a = await window.vaani.todayAssign({ personId: person.id, finding: todayPlain(f), ownerId: who.value, ownerName: name, due: due.value, note: note.value });
    if (!a.ok) { toast(a.error || "The task could not be made."); go.disabled = false; return; }
    toast(a.repeated ? `${name} already has this task.` : `Assigned to ${a.owner}. Voice to Tick will ask them to confirm the date.`);
    todayPaint(true);
  };
  const row = el("div", "tform"); row.append(who, due, note, go);
  p.append(row);
}
const todayPlain = (f) => ({ id: f.id, title: f.title, detail: f.detail, how: f.how });

// ---------- read it to me ----------
function todayScript(t) {
  const parts = [];
  if (t.headline) parts.push(t.headline.text);
  if (t.action.length) parts.push(`${t.action.length === 1 ? "One thing needs" : `${t.action.length} things need`} your action today.`, ...t.action.map((f, i) => `${i + 1}. ${f.title}. ${f.detail}`));
  else parts.push("Nothing needs your action today.");
  if (t.watch.length) parts.push("Keep an eye on: " + t.watch.map((f) => f.title).join(". ") + ".");
  if (t.good.length) parts.push("Going well: " + t.good.map((f) => f.title).join(". ") + ".");
  return parts.join(" ");
}
async function todayRead(auto) {
  const t = await todayLoad();
  if (!t || t.error || t.unsupported) { if (!auto) toast(t?.error || t?.unsupported || "Today is not ready yet."); return; }
  if (auto && !speakOn) return;
  todayReading = true; todayPaint();
  // The findings are written in English for now, so they are read in the English voice.
  try { await window.vaani.speak(todayScript(t), gender, "en-IN"); } finally { todayReading = false; todayPaint(); }
}
function todayStop() { window.vaani.speakStop(); todayReading = false; todayPaint(); }

// ---------- spoken questions about Today ----------
// "Tell me more about Moonstone", "why is E-Comm behind", "the first one": the question carries the finding it is
// about, so Vaani answers that exact thing. Words every finding shares (days, sales, budget…) prove nothing.
const TODAY_COMMON = new Set("hasn't ordered order orders days usually every last worth month months about this that sales channel behind ahead budget target year other regular customers customer past their usual ordering rhythm private limited india company started again free quantity times share pieces given more less than same dates crore lakh down tell what with from have been today yesterday week weeks quarter were going doing achievement revenue numbers".split(" "));
const ORDINAL = [/\b(first|1st|number one|top one|pehla|पहला)\b/i, /\b(second|2nd|number two|dusra|दूसरा)\b/i, /\b(third|3rd|number three|teesra|तीसरा)\b/i];
function todayAbout(text) {
  const t = todayNow; if (!t || t.error || t.unsupported || todayFor !== person?.id) return text;
  const all = [...(t.action || []), ...(t.watch || []), ...(t.good || [])];
  let pick = null;
  const ord = ORDINAL.findIndex((re) => re.test(text));
  if (ord >= 0 && t.action?.[ord] && /\b(one|item|action|card|thing)\b|एक|वाला/i.test(text)) pick = t.action[ord];
  if (!pick) {
    const said = VoiceLogic.words(text);
    let best = 0;
    for (const f of all) {
      // "month's" is the word "month": everyday words never pick a card, only names do ("Moonstone", "E-Comm").
      const keys = VoiceLogic.words(f.title).map((w) => w.replace(/'s$/, "")).filter((w) => w.length >= 4 && !TODAY_COMMON.has(w) && !TODAY_COMMON.has(w.replace(/'/g, "")) && !/^\d/.test(w));
      const hits = keys.filter((k) => said.some((w) => w.length >= 4 && VoiceLogic.same(w, k))).length;
      if (hits > best) { best = hits; pick = f; }
    }
  }
  return pick ? `${text}\n(This is about "${pick.title}" on my Today screen: ${pick.detail} ${pick.ask})` : text;
}
