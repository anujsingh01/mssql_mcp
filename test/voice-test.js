// Voice: telling the person's words from Vaani's own voice, when the person is cutting in, and how a spoken
// question finds the Today card it is about. The cases are taken from real sessions in Vaani's log.
// Usage: node test/voice-test.js
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V = createRequire(import.meta.url)(path.join(root, "app/renderer/voice-logic.js"));
let pass = 0, fail = 0;
const check = (l, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${l}${info ? "  — " + info : ""}`); };

// Vaani's own words, heard back through the speakers, slightly wrong: never the person cutting in.
const said = "Looks like your question got cut off before you could tell me what you'd like to know more about. Could you finish that thought for me? For example, you might want more on this month's sales, budget achievement";
const echoes = ["Your question got cut off before you could tell me what you'd like to know more about could you finish that thought for me for example you might want more on this month sales budget achieve",
  "Me me check", "Let me check that for", "for example you might want more on this month sales budget budget"];
check("Vaani hearing its own answer back (with words slightly wrong) does not cut itself off", echoes.every((e) => !V.isCuttingIn(e, said + " Let me check that for you")),
  echoes.filter((e) => V.isCuttingIn(e, said + " Let me check that for you")).join(" | "));
check("…and none of it is taken as a question afterwards", echoes.every((e) => V.stripEcho(e, said + " Let me check that for you") === ""));
check("The person really talking over Vaani does cut in", V.isCuttingIn("hang on show me Chennai instead", said));
check("Saying just “stop” or “wait” cuts in", V.isCuttingIn("stop", said) && V.isCuttingIn("wait", said));
const live = "This one's unclear to me — could you tell me a bit more about what you mean by \"the voice has been changed\"? Are you asking about a change in sales/revenue trend, a task in Voice to Tick, or something else?";
check("Its own answer misheard (“Go to me… invoice to…”), as in the live test, is dropped as echo", V.stripEcho("Go to me could you tell me a bit more about what you mean by the voice has been changed are you asking about a change in sales revenue trend a task invoice to or something else", live + " Looking into it") === "");
check("The person's words after Vaani's echo are kept, the echo dropped", V.stripEcho("budget achievement tell me about Moonstone Ventures", said) === "tell me about Moonstone Ventures");
check("With nothing said by Vaani, every word is the person's", V.stripEcho("Tell me more about Moonstone ventures", "") === "Tell me more about Moonstone ventures");

// The listening helper: a last empty result must never wipe out the words, and an unfinished sentence waits longer.
const swift = fs.readFileSync(path.join(root, "app/native/listen.swift"), "utf8");
check("The listening helper never lets an empty last result replace what was said", /if !t\.isEmpty \{/.test(swift));
check("A sentence ending in “about” waits longer before Vaani answers", /"about"/.test(swift) && /pauseFor\(lastText\)/.test(swift));
check("After a pause, a new piece of text is added to the earlier one, not put in its place", /committed = \(committed \+ " " \+ lastPiece\)/.test(swift) && /let full = \(committed \+ " " \+ lastPiece\)/.test(swift));
const main = fs.readFileSync(path.join(root, "app/main.js"), "utf8");
check("Hindi joining words in English letters (ka, ki, mein, aur) make Vaani wait for the rest of the sentence", /"ka", "ki", "ke", "mein"/.test(fs.readFileSync(path.join(root, "app/native/listen.swift"), "utf8")));
check("Words said after a pause, while Vaani is still on the last answer, go with the earlier words", /pendingMore = \{ prev: lastTurn\.text/.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")) && /bargedFrom = lastTurn/.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")) && /prev: more\.prev \|\| null/.test(fs.readFileSync(path.join(root, "app/preload.js"), "utf8")));
check("Messy words the fast lane misses are tidied by a small model at the same time as the brain, never instead of it", /class Tidy/.test(main) && /Promise\.race\(\[brainRun/.test(main));
check("Thinking aloud: short lines before or between tool calls are spoken at once, queued after “let me check”", /stage: "aloud"/.test(main) && /if \(append\) chain = chain\.then\(\(\) => fillerDone\)/.test(main) && /p\.stage === "aloud"/.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")));
check("Spoken numbers are rounded the way people say them", V.earNumbers("Jaipur is up 47.7 percent, at 31.24 crore, and Goa 3.46 crore, up 4.25%") === "Jaipur is up about 48 percent, at about 31 crore, and Goa 3.5 crore, up about 4.3%", V.earNumbers("Jaipur is up 47.7 percent, at 31.24 crore, and Goa 3.46 crore, up 4.25%"));
check("Already rounded words are left alone (“about 2,500 crore”, “just under 180 crore”)", V.earNumbers("about 2,500 crore, just under 180 crore, up 27 percent") === "about 2,500 crore, just under 180 crore, up 27 percent");
check("Holding lines after 2.5 seconds of quiet while the brain works, at most twice", /Date\.now\(\) - quietSince < 2500/.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")) && /hold: \(\) => \[/.test(main));
check("“Remember my voice, I'm …” learns a voice from two sentences; meeting lines carry the recognised speaker to the brain", /ENROL = /.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")) && /\[\$\{m\.who\.name\} · id \$\{m\.who\.id\}\]/.test(fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8")) && /speakerAsk\(\{ cmd: "identify"/.test(main));
{ const rj = fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8"); const re = new RegExp(rj.match(/const YES = \/(.*)\/i;/)[1], "i");
  check("A spoken offer: “yes”, “haan”, “sure”, “हाँ” ask it", ["Yes.", "yes please", "Haan", "haan ji", "Sure", "हाँ", "okay", "go ahead"].every((t) => re.test(t)));
  check("…but a real question is not taken as a yes", !["Yes, and how is Chennai doing?", "okay so what about Pune", "sure but show me last month"].some((t) => re.test(t)));
  check("At most every other answer carries an offer, never after the morning brief", /!offeredLast && !opts\.brief/.test(rj)); }
{ const rj = fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8");
  const on = new RegExp(rj.match(/const HEADSUP_ON = \/(.*)\/i;/)[1], "i"), off = new RegExp(rj.match(/const HEADSUP_OFF = \/(.*)\/i;/)[1], "i");
  check("The heads-up is off unless asked for", /store\.get\("headsUp", false\)/.test(rj));
  check("“Tell me what matters when I start” switches it on; “stop telling me what matters” switches it off", on.test("Vaani, tell me what matters when I start") && on.test("give me a heads-up please") && off.test("stop telling me what matters") && off.test("no more heads-ups"));
  check("Ordinary questions do not switch it", !on.test("Tell me how sales are doing") && !off.test("stop the reminder for Jaipur"));
  check("The full heads-up comes once a day; later only a newly late task", /headsUpSaid/.test(rj) && /const first = said\.day !== day;/.test(rj)); }
check("A finished sentence is answered after a 1-second pause (talking over Vaani too)", /\[lang, "--auto", "1\.0", "8"\]/.test(main) && /"--auto", "1\.0", "8", "--duplex"/.test(main));
check("A sentence that stops on a joining word still waits about 5 seconds", /pauseSec \+ 3\.8/.test(fs.readFileSync(path.join(root, "app/native/listen.swift"), "utf8")));
check("Apple's words that already make a clear everyday question skip the second listening pass", /log\("heard clearly"/.test(main));
const html = fs.readFileSync(path.join(root, "app/renderer/index.html"), "utf8"), rjs = fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8");
check("The ordinary microphone closes while Vaani talks, and opens again when it stops", /if \(listening\) \{ drop = true; window\.vaani\.listenStop\(\); \}/.test(rjs) && /if \(conversation && !needsQuiet && \(!busy \|\| bargeIn\)\) setTimeout/.test(rjs) && /if \(keepTalking && \(talking \|\| voiceQueued\)\) return;/.test(rjs));
check("Talking over Vaani uses the echo-cancelled helper, only in a conversation", /bargeIn && conversation && !needsQuiet/.test(rjs) && /"--duplex"/.test(main) && /kAudioUnitSubType_VoiceProcessingIO/.test(fs.readFileSync(path.join(root, "app/native/listen.swift"), "utf8")));
check("Cutting in stops Vaani at once and says no more of that answer", /VoiceLogic\.isCuttingIn\(m\.text, d\.said, 2\)/.test(main) && /speakSeq\+\+; chain = Promise\.resolve\(\); queued = 0;/.test(main) && /m\.barge\) \{ cutShort = true;/.test(rjs));
check("Whatever the microphone caught as Vaani started talking is thrown away, not asked", /if \(drop\) \{ drop = false; buffer = ""; return; \}/.test(rjs));
check("Vaani does not read Today out by itself at sign-in unless the person turns that on", /id="autobrief">/.test(html) && /store\.get\("autoToday", false\)/.test(rjs));

{ const re = new RegExp(rjs.match(/const UNFINISHED = \/(.*)\/i;/)[1], "i");
  check("A sentence ending on a joining word waits for the rest (“…doing in the”, “…6 mahine ka”, “…महीने का”)", ["How is revenue doing in the", "Jaipur branch mein pichle 6 mahine ka", "जयपुर ब्रांच में पिछले 6 महीने का", "show me sales for"].every((t) => re.test(t)));
  check("A finished sentence is answered at once (“How is revenue this year?”, “Chennai this month”)", !["How is revenue this year?", "Chennai this month", "how will this month end", "Show Jaipur sales for the last 6 months"].some((t) => re.test(t))); }
// A spoken question finds its Today card.
const ctx = { VoiceLogic: V, console, window: {}, document: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "app/renderer/today.js"), "utf8") + "\nthis.todayAbout = todayAbout; this.setToday = (t, p) => { todayNow = t; todayFor = p.id; person = p; };", ctx);
ctx.setToday({ action: [
  { title: "Moonstone Ventures Llp hasn't ordered for 104 days", detail: "They usually order every 3 days.", ask: "Why might Moonstone Ventures Llp have stopped ordering?" },
  { title: "Superwell Comtrade Pvt Ltd hasn't ordered for 111 days", detail: "Every 3 days.", ask: "Why might Superwell Comtrade have stopped ordering?" }],
  watch: [{ title: "The E-Comm B2B channel is 18% behind this month's budget", detail: "₹6.19 crore short.", ask: "Why is E-Comm B2B behind its budget this month?" }],
  good: [{ title: "Cooking sales are 55% up on last year", detail: "₹23 crore more.", ask: "What is driving the growth in Cooking?" }] }, { id: "finance" });
const q = (t) => ctx.todayAbout(t);
check("“Tell me more about Moonstone ventures” carries the Moonstone card", /Why might Moonstone/.test(q("Tell me more about Moonstone ventures")));
check("“Tell me more about moon stone” (heard as two words) still finds it", /Moonstone/.test(q("tell me more about moon stone ventures")));
check("“Why is e-comm behind” carries the E-Comm card", /E-Comm B2B behind/.test(q("why is e-comm b2b behind")));
check("“The second one” carries the second action", /Superwell/.test(q("tell me about the second one")));
check("A question about something else is left as it is", q("What were sales in Chennai yesterday?") === "What were sales in Chennai yesterday?");
check("“How were sales this month?” (as in the live test) is not taken as about the “this month's budget” card", q("How were sales this month?") === "How were sales this month?");

// Small talk: answered at once like a person, never "let me check" or a list of what Vaani can do.
const S = createRequire(import.meta.url)(path.join(root, "app/renderer/smalltalk.js"));
const r = (t, o = {}) => S.reply(t, { hour: 9, n: 0, ...o });
check("“Good morning” gets “Very good morning! How can I help you today?”", r("Good morning")?.say === "Very good morning! How can I help you today?", r("Good morning")?.say);
check("“Good afternoon Vaani” mirrors the afternoon", /^Very good afternoon!/.test(r("Good afternoon Vaani", { hour: 15 })?.say || ""));
check("“Hi” at 3 pm says hello and good afternoon", /^Hello! Good afternoon\./.test(r("Hi", { hour: 15 })?.say || ""));
check("“Actually hi how is going” (as heard live) is answered as how-are-you", r("Achu hi how is going")?.kind === "how");
check("“How are you?” asks back", /How about you\?|How are you/.test(r("how are you?")?.say || ""));
check("“Great” after Vaani asked how you are is the answer; otherwise it is just “nice”", r("great", { after: "how" })?.kind === "fine" && r("great")?.kind === "nice");
check("“Good night” says good night and ends", r("Good night")?.kind === "night");
check("Hindi: “नमस्ते” and “आप कैसे हैं” are answered in Hindi", /नमस्ते/.test(r("नमस्ते", { lang: "hi-IN" })?.say || "") && r("आप कैसे हैं", { lang: "hi-IN" })?.kind === "how");
check("A real question is never small talk", ["Good morning, how did sales do yesterday?", "Moonstone ventures", "tell me about the second one", "how are we doing against budget", "hi show me Chennai"].every((t) => !r(t)),
  ["Good morning, how did sales do yesterday?", "Moonstone ventures", "tell me about the second one", "how are we doing against budget", "hi show me Chennai"].filter((t) => r(t)).join(" | "));
check("A greeting with a question gets the greeting back before the answer", S.opener("Good morning, how did sales do yesterday?", { hour: 9 }) === "Very good morning! Let me check that for you.");
check("No reply lists what Vaani can do (revenue, budget, targets…)", ["Good morning", "hi", "how are you", "great", "okay"].every((t) => !/revenue|budget|target/i.test(r(t)?.say || "")));
check("The greeting is taken off the question before the brain answers, so it does not greet twice", S.withoutGreeting("Good morning Vaani, how were sales yesterday?") === "How were sales yesterday?" && S.withoutGreeting("Hi, good evening. Show me Chennai") === "Show me Chennai");
const rend0 = fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8");
check("Only short replies (fine, nice) end early; a greeting keeps the full wait so a question after it is not cut", /st\.kind === "fine" \|\| st\.kind === "nice"\)\) quickEnd/.test(rend0) && !/kind === "greet" \?/.test(rend0));
check("With the microphone closed while Vaani talks, repeating Vaani's words is never dropped as echo", /if \(!listening\) heard = "";/.test(rend0));
const rend = fs.readFileSync(path.join(root, "app/renderer/renderer.js"), "utf8");
check("The screen answers small talk itself, before asking the brain", /SmallTalk\.reply\(text/.test(rend) && /if \(st\) \{ smallTalk\(text, st\); return; \}/.test(rend));


// Spoken answers stay short
{
  const long = "Moonstone Ventures has gone quiet and their last order was 17 August. Orders had already been shrinking since April, from about 5 crore down to 1 crore. They bought cooktops, kettles and air fryers across Bangalore, Calcutta, Mumbai and Pune. A steady decline and then a hard stop usually means a credit hold or a dispute, so call them this week.";
  const s = V.spoken(long);
  check("A long spoken answer is cut at whole sentences, about fifty words", s.cut && s.words <= V.SPOKEN_WORDS && /\.$/.test(s.text) && s.text.startsWith("Moonstone"), `${s.words} words`);
  check("A short spoken answer is said in full", !V.spoken("Sales are up 9% this year. Online is leading.").cut);
  const first = V.spoken("Moonstone Ventures has gone quiet and their last order was 17 August.");
  check("The rest of an answer counts the words already spoken", V.spoken(long.slice(first.text.length), first.words).words <= V.SPOKEN_WORDS);
  check("A first sentence longer than the limit is still spoken (never silence)", V.spoken("word ".repeat(70).trim() + ".").text.length > 0);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
