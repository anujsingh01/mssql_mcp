// The fast lane: everyday questions ("how is revenue this year?", "how will this month end?", "only the South")
// answered straight from the morning copy with the same certified tools, in well under a second, without the
// language model. Anything it does not fully understand is passed on to the model (a "miss"); it never guesses.
// Run as `node src/fast.js --serve`: one JSON request per line in, one JSON answer per line out.
import readline from "node:readline";
import { loadKey } from "./keys.js";
import * as local from "./local.js";
import { registerCertified } from "./certified.js";
import { registerInsight } from "./insight.js";
import pack from "./company.cjs";

// ---------- words ----------
const norm = (s) => ` ${String(s || "").toLowerCase().replace(/(\p{L})(\d)/gu, "$1 $2").replace(/(\d)(\p{L})/gu, "$1 $2").replace(/[’']/g, "").replace(/[^\p{L}\p{M}\p{N}&]+/gu, " ").replace(/\s+/g, " ").trim()} `;
const has = (q, re) => re.test(q);
const W = (list) => new RegExp(` (?:${list})(?= )`, "u");

const WHY = W("why|reason|reasons|cause|caused|causes|drove|driving|explain|क्यों|कारण|वजह");
const NOT_MINE = W("last month|previous month|last quarter|previous quarter|next month|next year|पिछले महीने|पिछली तिमाही|अगले");
const PIECES = W("pieces|piece|units|unit|quantity|volume|qty|पीस|यूनिट|मात्रा");
const SALESW = W("revenue|sales|sale|turnover|business|numbers|selling|sold|रेवेन्यू|बिक्री|सेल्स|सेल|बिजनेस|बिज़नेस|कारोबार");
const DOING = W("how are we doing|how we doing|how is it going|how are things|whats going on|what is going on|कैसा चल रहा|क्या चल रहा");
const FORECAST = W("end|ends|ending|close|closes|closing|finish|land|forecast|projection|projected|expected|खत्म|ख़त्म|अंत|अनुमान");
const TARGET = W("target|targets|टारगेट|लक्ष्य");
const BUDGET = W("budget|budgets|बजट");
const RANK = W("best|worst|fastest|slowest|top|bottom|rank|ranking|ranked|leading|lagging|highest|lowest|growing|weakest|strongest|सबसे");
const BRANCHW = W("branch|branches|ब्रांच|शाखा|शाखाएं|शाखाओं");
const WORST = W("worst|slowest|bottom|lagging|lowest|weakest|poorest|declining|falling|सबसे खराब|सबसे कमजोर|सबसे धीमी");
const TREND = W("trend|trends|month by month|monthly|every month|each month|ट्रेंड|हर महीने");
const YESTERDAY = W("yesterday|yesterdays|कल");
const DEFINE = /^ (?:what is|whats|what are|who is|who are|meaning of|define|क्या है|मतलब)(?= )|मतलब|(?: what does .* mean )/u;
const HOWIS = / how (?:is|are|was|were|s) .*(?:doing|going|performing|placed|faring)(?= )/u;
const FOLLOW = /^ (?:and|now|only|just|what about|how about|same for|then|also|और|अब|सिर्फ|केवल)(?= )/u;
const ALL = W("overall|all india|whole company|total company|everything|everywhere|पूरी कंपनी|कुल");

const PERIODS = [
  ["WEEK", W("is hafte|pichle hafte|last 7 days|last seven days|past 7 days|past seven days|this week|last week|past week|7 days|seven days|पिछले 7 दिन|पिछले सात दिन|पिछले 7 दिनों|पिछले सात दिनों|इस हफ्ते|इस हफ़्ते|पिछले हफ्ते|पिछले हफ़्ते|पिछले हफ़ते|पिछले हफते|इस हफ़ते|इस हफते")],
  ["MTD", W("this month|this months|month so far|mtd|current month|month to date|is month|is mahine|is maheene|इस महीने|इस माह|महीने")],
  ["QTD", W("this quarter|this quarters|quarter so far|qtd|current quarter|is quarter|is timahi|इस तिमाही|तिमाही")],
  ["YTD", W("this year|this years|year so far|ytd|financial year|this fy|fy so far|year to date|so far this year|is saal|is sal|is year|इस साल|इस वर्ष|साल")],
];
const HI_REGIONS = { "दक्षिण": "South", "साउथ": "South", "साउट": "South", "नार्थ": "North", "वेस्ट": "West", "इस्ट": "East", "उत्तर": "North", "नॉर्थ": "North", "पूर्व": "East", "ईस्ट": "East", "पश्चिम": "West", "वेस्ट": "West" };

// Every word a fast question may contain. A word outside this list (a customer, a product, "stock", "why") sends
// the question to the model instead.
const FILLER = new Set(`how is are was were the a an our my we us me i you it its be been doing did do does going go goes look looks looking
tell show give what whats what's about of in on at for so far to from compared compare comparison with against vs versus last
year years this that month months quarter week days day past sales revenue turnover business numbers number total overall
pieces piece units unit quantity volume qty now only just and please okay ok then ytd mtd qtd fy financial same period time till
until date today up down there current currently latest yesterday figure figures performance perform performing can could would
want know like see check let lets hi hey vaani so far region branch branches channel side area zone end ends ending close closes
closing finish land forecast projection projected expected will shall should going be target targets need needed per hit achieve
achieved achievement short gap away much many more budget budgets above below ahead behind plan best worst fastest slowest growing
growth top bottom rank ranking ranked leading lagging highest lowest weakest poorest declining falling which who trend trends by
every each monthly selling sold sale all india whole company everything everywhere things 7 seven 12 twelve doing were stand standing
where get getting got or whole kitna kitni kitne hua hui huyi raha rahi rahe chal batana bolo hamara hamari humara apna yeh ye ab tak abhi yesterdays over came come coming done made earned generated booked billed sell sells has have had remaining left daily balance performing strongest november october december january february march april may june july august september model models growth mein main ka ki ke aur dikhao dikhaiye batao bataiye pichle pichhle mahine mahino mahinon saal hai kaisa kaise kya sirf chhe chhah teen char paanch nau barah three four five six nine twelve entire status update quick hows wheres also again same what's tell`.split(/\s+/).filter(Boolean));
const FILLER_HI = new Set(`कैसा कैसी कैसे है हैं था थी थे रहा रही रहे इस उस साल वर्ष महीने महीना माह का की के को में से पर पिछले पिछली मुकाबले तुलना
बिक्री रेवेन्यू सेल्स सेल बिजनेस बिज़नेस कारोबार अब तक हमारा हमारी हमारे मेरा मेरी मेरे क्या बताओ बताइए बताओगे बताएं बताइये दिखाओ दिखाइए सिर्फ केवल
और तिमाही हफ्ते हफ़्ते दिन दिनों सात कितना कितनी कितने पीस यूनिट मात्रा कल खत्म ख़त्म अंत अनुमान होगा होगी होगे टारगेट लक्ष्य बजट ऊपर नीचे आगे पीछे
ब्रांच शाखा शाखाएं शाखाओं सबसे अच्छी अच्छा खराब कमजोर तेज़ तेज धीमी बढ़ रही बढ़ रहा ट्रेंड हर पूरी कंपनी कुल चल जरा ज़रा जी प्लीज़ ठीक ओके हम लोग
आया आई आए हुआ हुई हुए गया गई रहा रहे हफ़ते हफते मॉडल ग्रोथ महीनों छह छः तीन चार पांच पाँच नौ बारह दक्षिण साउथ उत्तर नॉर्थ पूर्व ईस्ट पश्चिम वेस्ट चाहिए रोज़ रोज प्रति हासिल पहुंचे पहुँचे ना न`.split(/\s+/).filter(Boolean));

// ---------- the company's names, from its copy ----------
let NAMES = null;
function names() {
  if (NAMES) return NAMES;
  const db = local.openCopy(); if (!db) return { list: [] };
  const list = [];
  const distinct = (col) => db.prepare(`SELECT DISTINCT ${col} AS x FROM cube WHERE ${col} IS NOT NULL AND ${col} <> ''`).all().map((r) => r.x);
  for (const r of distinct("region")) if (["South", "East", "North", "West"].includes(r)) list.push({ kind: "region", value: r, words: norm(r).trim() });
  for (const b of distinct("branch")) if (!/factory|warehouse|^so /i.test(b)) list.push({ kind: "branch", value: b, words: norm(b).trim() });
  for (const c of distinct("channel")) if (!/^others?$/i.test(c)) list.push({ kind: "channel", value: c, words: norm(c).trim() });
  for (const [w, v] of Object.entries(HI_REGIONS)) list.push({ kind: "region", value: v, words: w });
  // The company's own Hindi spellings of its branch names (companies/<id>/names-hi.json), when it has them.
  let hiNames = {}; try { hiNames = pack.json("names-hi.json"); } catch {}
  const branches = new Set(list.filter((n) => n.kind === "branch").map((n) => n.value));
  for (const [b, spellings] of Object.entries(hiNames)) if (branches.has(b)) for (const w of spellings) list.push({ kind: "branch", value: b, words: norm(w).trim() });
  list.sort((a, b) => b.words.length - a.words.length); // longest first, so "e comm b2b" wins over a shorter name inside it
  return (NAMES = { list });
}

/** Reads a question into what the fast lane would do with it, or null if the model should answer. */
export function understand(question, last = null) {
  let q = norm(question);
  if (!q.trim() || has(q, WHY) || has(q, NOT_MINE)) return null;
  // A sentence that stops on "this", "the", "last", "in"… was cut short; answering it would mean guessing the rest.
  if (/ (?:this|that|these|the|a|an|last|next|past|in|of|for|to|and|or|by|from|with|between|than|ka|ki|ke|mein|का|की|के|में|पिछले) $/u.test(q)) return null;
  // "Last year" on its own asks about last year itself, which the tools do not answer as a period.
  if (/ last year /.test(q) && !/ (?:compared|compare|vs|versus|against|than|on|over|with|to) last year /.test(q)) return null;
  const f = {};
  for (const n of names().list) {
    const re = new RegExp(` ${n.words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: (?:region|branch|channel|zone|side))?(?= )`, "u");
    if (re.test(q)) { if (f[n.kind] && f[n.kind] !== n.value) return null; f[n.kind] = n.value; q = q.replace(re, " "); }
  }
  // Anything left that is not an everyday word is something the fast lane does not know.
  const left = q.trim().split(" ").filter((w) => w && !FILLER.has(w) && !FILLER_HI.has(w) && !/^\d{1,2}$/.test(w));
  if (left.length) return null;
  // "last 6 months", "पिछले 6 महीने", "pichle chhe mahine": a month-by-month trend of that length.
  const mm = q.match(/ (?:last|past|पिछले|pichle|pichhle) (\d{1,2}|three|four|five|six|nine|twelve|तीन|चार|पांच|पाँच|छह|छः|नौ|बारह|teen|char|paanch|chhe|chhah|nau|barah) (?:months|month|महीने|महीनों|mahine|mahino|mahinon)(?= )/u);
  const WORDN = { three: 3, four: 4, five: 5, six: 6, nine: 9, twelve: 12, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "नौ": 9, "बारह": 12, teen: 3, char: 4, paanch: 5, chhe: 6, chhah: 6, nau: 9, barah: 12 };
  const months = mm ? Math.min(19, Math.max(3, Number(mm[1]) || WORDN[mm[1]] || 0)) || null : null;
  // A month by name means "this month" only when it is the month the data is in ("how will November close");
  // any other month is a period the fast lane does not answer.
  const named = MONTHS.en.find((m) => q.includes(` ${m.toLowerCase()} `));
  let nameMonth = false;
  if (named) { const asOf = local.localInfo()?.data_as_of; if (!asOf || monthOf(asOf, "en") !== named) return null; nameMonth = true; }
  const period = months ? null : (PERIODS.find(([, re]) => has(q, re)) || [])[0] || (nameMonth ? "MTD" : undefined);
  // A period word that was not understood ("South quarter", "the month") must not fall back to a default period.
  const loose = q.replace(/ (?:compared|compare|vs|versus|against|than|on|over|with|to) last year /g, " ").replace(/ per day /g, " ");
  if (!period && !months && / (?:months?|quarters?|weeks?|years?|days?|महीने|महीना|साल|हफ्ते|हफ़्ते|तिमाही|mahine|saal|hafte) /u.test(loose) && !has(q, FORECAST)) return null;
  if (has(q, DEFINE) && !period && ![SALESW, PIECES, TARGET, BUDGET, TREND, FORECAST].some((re) => has(q, re))) return null; // "what is ARD?"
  const measure = has(q, PIECES) ? "quantity" : null;
  const clear = has(q, ALL);
  let intent = null;
  if (has(q, BUDGET)) intent = "budget";
  else if (has(q, TARGET)) intent = "target";
  else if (has(q, TREND) || months) intent = "trend";
  else if (has(q, BRANCHW) && has(q, RANK)) intent = "rank";
  else if (has(q, FORECAST) && (period === "MTD" || !period)) intent = "forecast";
  else if (has(q, YESTERDAY)) intent = "yesterday";
  else if (has(q, SALESW) || has(q, PIECES) || has(q, DOING) || has(q, HOWIS)) intent = "summary";
  const words = q.trim().split(" ").filter(Boolean).length;
  // A short follow-up ("only the South", "and pieces?", "this month?") changes the previous question; a question
  // that names its own measure or period without a follow-up word starts fresh.
  const cue = has(norm(question), FOLLOW);
  const followup = last && (Object.keys(f).length || period || measure || clear) && words <= 8 && (cue || (!intent && !measure && !(period && Object.keys(f).length)));
  // A follow-up to something the fast lane did not answer ("now only Chennai" after quiet customers) is the brain's.
  if (cue && !last && !intent) return null;
  if (followup && (!intent || (cue && intent === "summary"))) {
    const lf = clear ? {} : { ...last.filters };
    if (f.region) { delete lf.branch; lf.region = f.region; }
    if (f.branch) { delete lf.region; lf.branch = f.branch; }
    if (f.channel) lf.channel = f.channel;
    if (last.intent === "rank" && (lf.branch || lf.channel)) return null;
    return { ...last, filters: lf, period: period || last.period, measure: measure || last.measure, followup: true };
  }
  if (!intent && (Object.keys(f).length || period) && !has(q, FORECAST)) intent = "summary"; // "Chennai this month"
  if (intent === "summary" && (has(q, RANK) || has(q, WORST))) return null; // "the weakest branch": a ranking it did not understand
  if (!intent) return null;
  if (intent === "rank" && (f.branch || f.channel)) return null; // branches are ranked company-wide, or within a region
  return { intent, filters: f, period: period || (intent === "budget" || intent === "trend" ? "YTD" : "MTD"), measure: measure || "revenue", worst: has(q, WORST), ...(months ? { months } : {}),
    explicit: !!(period || months) || intent === "yesterday" || intent === "forecast" }; // the period came from the words themselves
}

// ---------- numbers for the ear and the eye ----------
const IN = (v, d = 0) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
const cr = (r) => Number(r) / 1e7;
// Money as a person says it: rounded to a friendly figure, with "just under" or "just over" when that is closer to
// the truth ("just under 2,500 crore" for 2,483). The exact figure is on the screen.
function moneySay(r, hi) {
  const c = Math.abs(cr(r)); const u = hi ? ["करोड़", "लाख"] : ["crore", "lakh"];
  if (c < 1) return `${IN(Math.max(1, Math.round(c * 100)))} ${u[1]}`;
  if (c < 10) return `${IN(c, 1).replace(/\.0$/, "")} ${u[0]}`;
  const step = c >= 1000 ? 50 : c >= 100 ? 10 : 1, near = Math.round(c / step) * step, off = (c - near) / near;
  if (hi || step === 1) return `${IN(near)} ${u[0]}`;
  if (Math.abs(off) < 0.004) return `about ${IN(near)} ${u[0]}`;
  return `${off < 0 ? "just under" : "just over"} ${IN(near)} ${u[0]}`;
}
// How big a change sounds: "up a strong 27 percent", "up about 9 percent", "down slightly, about 2 percent".
function moveWords(g) {
  const p = pctNum(g), a = Math.abs(g);
  if (g >= 0) return a >= 20 ? `up a strong ${p} percent` : a < 3 ? `up slightly, about ${p} percent` : `up about ${p} percent`;
  return a >= 15 ? `down sharply, about ${p} percent` : a < 3 ? `down slightly, about ${p} percent` : `down about ${p} percent`;
}
const moneyShow = (r) => (Math.abs(cr(r)) >= 1 ? `₹${IN(cr(r), 2)} Cr` : `₹${IN(Number(r) / 1e5, 1)} L`);
function piecesSay(n, hi) {
  const a = Math.abs(n), u = hi ? ["करोड़", "लाख", "हज़ार", "पीस"] : ["crore", "lakh", "thousand", "pieces"];
  if (a >= 1e7) return `${IN(a / 1e7, 1).replace(/\.0$/, "")} ${u[0]} ${u[3]}`;
  if (a >= 1e5) return `${IN(Math.round(a / 1e5))} ${u[1]} ${u[3]}`;
  if (a >= 1e3) return `${IN(Math.round(a / 1e3))} ${u[2]} ${u[3]}`;
  return `${IN(a)} ${u[3]}`;
}
const piecesShow = (n) => (Math.abs(n) >= 1e7 ? `${IN(n / 1e7, 2)} Cr` : Math.abs(n) >= 1e5 ? `${IN(n / 1e5, 2)} L` : IN(n));
const pctNum = (p) => { const a = Math.abs(Number(p)); return a < 10 ? IN(a, 1).replace(/\.0$/, "") : IN(Math.round(a)); };
const pctShow = (p) => (p == null ? "" : `${p > 0 ? "+" : ""}${IN(p, 1)}% vs last year`);
const tone = (p) => (p == null ? "neutral" : p > 0.5 ? "good" : p < -0.5 ? "bad" : "neutral");

const MONTHS = { en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  hi: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"] };
const DAYS = { en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"] };
const D = (iso) => new Date(iso + "T00:00:00Z");
const monthOf = (iso, L) => MONTHS[L][D(iso).getUTCMonth()];
const monthDone = (iso) => { const d = D(iso); d.setUTCDate(d.getUTCDate() + 1); return d.getUTCDate() === 1; };
const short = (m) => monthOf(m + "-01", "en").slice(0, 3);
let turn = 0; const pick = (arr) => arr[turn % arr.length];

// "so far this year", "in November", "in the last 7 days" ...
function when(period, asOf, L) {
  const m = monthOf(asOf, L), done = monthDone(asOf);
  if (L === "hi") return { YTD: "इस साल अब तक", QTD: "इस तिमाही में अब तक", MTD: done ? `${m} में` : "इस महीने अब तक", WEEK: "पिछले 7 दिनों में" }[period];
  return { YTD: "so far this year", QTD: "so far this quarter", MTD: done ? `in ${m}` : "so far this month", WEEK: "in the last 7 days" }[period];
}
function whenTitle(period, asOf, lower) {
  const t = { YTD: "This financial year so far", QTD: "This quarter so far", MTD: monthDone(asOf) ? monthOf(asOf, "en") : "This month so far", WEEK: "Last 7 days" }[period];
  return lower && (period !== "MTD" || !monthDone(asOf)) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}
const span = (P, asOf) => ({ YTD: "this year so far", QTD: "this quarter so far", WEEK: "in the last 7 days", MTD: monthDone(asOf) ? "in " + monthOf(asOf, "en") : "this month so far" }[P]);
function where(f, L) {
  const n = f.branch || f.region || f.channel; if (!n) return "";
  if (L === "hi") return `${f.region ? { South: "दक्षिण", North: "उत्तर", East: "पूर्व", West: "पश्चिम" }[f.region] : n} में `;
  return f.channel && !f.branch && !f.region ? `In ${n}, ` : `In ${f.region ? "the " + n : n}, `;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- each kind of answer ----------
// An offer of one useful next step, said after the answer ("Want me to see what's driving it?"); "yes" asks it.
// A Hindi offer asks in Hindi (with the English question alongside), so the reply stays in Hindi.
const PERIOD_EN = { YTD: "this year", QTD: "this quarter", MTD: "this month", WEEK: "in the last 7 days" };
const PERIOD_HI = { YTD: "इस साल", QTD: "इस तिमाही", MTD: "इस महीने", WEEK: "पिछले 7 दिनों में" };
const offer = (hi, sayEn, askEn, sayHi, askHi) => (hi ? { say: sayHi, ask: `${askHi} (${askEn})` } : { say: sayEn, ask: askEn });
async function summary(t, x, L) {
  const hi = L === "hi", f = x.filters, P = x.period;
  const s = await t("sales_summary", { period: P, measure: x.measure, ...f });
  const by = f.channel ? (f.branch ? null : "branch") : "channel";
  const m = by ? await t("why_did_it_move", { period: P, measure: x.measure, by, top: 5, ...f }) : null;
  const a = s.answer, asOf = s.receipt.data_as_of, rev = a.domestic_revenue, pcs = a.pieces;
  const isRev = x.measure === "revenue", g = isRev ? rev.growth_pct : pcs.growth_pct;
  const val = isRev ? moneySay(rev.this_period.rupees, hi) : piecesSay(pcs.this_period, hi);
  const w = when(P, asOf, L), at = where(f, L);
  const top = m?.answer.biggest_causes?.[0], dim = by === "branch" ? "branch" : "channel";
  const sameSign = top && Math.sign(top.change) === Math.sign(m.answer.total.change);
  const moveSay = top ? (isRev ? moneySay(Math.abs(top.change), hi) : piecesSay(Math.abs(top.change), hi)) : "";
  let say;
  if (hi) {
    const dir = g >= 0 ? "ज़्यादा" : "कम";
    say = `${at}${w} ${isRev ? "रेवेन्यू" : "बिक्री"} करीब ${val} ${isRev ? "रहा" : "रही"}, पिछले साल से लगभग ${pctNum(g)} प्रतिशत ${dir}।`;
    if (top && sameSign) say += ` सबसे बड़ा हाथ ${top[dim]} का रहा, करीब ${moveSay} ${top.change >= 0 ? "की बढ़त" : "की गिरावट"}।`;
  } else {
    const up = g >= 0 ? "up" : "down";
    const lead = isRev
      ? pick([`${at ? at + "revenue's" : "Revenue's"} ${moveWords(g)} ${w}, at ${val}.`,
        `${at ? at + "we're" : "We're"} at ${val} ${w}, ${moveWords(g)} on last year.`,
        `${w.charAt(0).toUpperCase() + w.slice(1)}${at ? ` ${at.replace(/^In /, "in ").replace(/, $/, "")}` : ""}, revenue's at ${val}, ${moveWords(g)}.`])
      : `${at ? at + "we" : "We"} sold ${val} ${w}, ${moveWords(g)} on last year.`;
    say = cap(lead.trim());
    if (top && sameSign) say += top.change >= 0
      ? pick([` ${top[dim]}'s doing most of the heavy lifting, adding ${moveSay}.`, ` The biggest push came from ${top[dim]}, up ${moveSay}.`, ` Most of that came from ${top[dim]}, ${moveSay} more than last year.`])
      : pick([` The biggest drag was ${top[dim]}, down ${moveSay}.`, ` Most of the drop came from ${top[dim]}, ${moveSay} less than last year.`]);
  }
  const causes = (m?.answer.biggest_causes || []).slice(0, 6);
  const unit = isRev ? "₹ Cr" : "pieces", conv = (v) => (isRev ? Math.round(cr(v) * 100) / 100 : v);
  return {
    say,
    headline: `${at.replace(/^In (the )?/, "").replace(/, $/, " ")}${isRev ? "revenue" : "pieces"} ${span(P, asOf)}: ${isRev ? moneyShow(rev.this_period.rupees) : piecesShow(pcs.this_period)}, ${g > 0 ? "+" : ""}${IN(g, 1)}%`.replace(/^./, (c) => c.toUpperCase()),
    tiles: [
      { label: hi ? "रेवेन्यू" : "Revenue", value: moneyShow(rev.this_period.rupees), change: pctShow(rev.growth_pct), tone: tone(rev.growth_pct) },
      { label: hi ? "पिछले साल इन्हीं दिनों" : "Same dates last year", value: moneyShow(rev.same_dates_last_year.rupees), tone: "neutral" },
      { label: hi ? "पीस" : "Pieces", value: piecesShow(pcs.this_period), change: pctShow(pcs.growth_pct), tone: tone(pcs.growth_pct) },
    ],
    chart: causes.length ? { type: "bar", title: `${whenTitle(P, asOf)}: ${isRev ? "revenue" : "pieces"} by ${dim} against last year`, unit,
      labels: causes.map((c) => c[dim]), series: [{ name: "This period", values: causes.map((c) => conv(c.this_period)) }, { name: "Last year", values: causes.map((c) => conv(c.last_year)) }] } : null,
    table: null,
    why: top ? (hi ? null : `${top[dim]} moved the most: ${top.change >= 0 ? "+" : "−"}${isRev ? moneyShow(Math.abs(top.change)) : piecesShow(Math.abs(top.change)) + " pieces"} (${pctShow(top.growth_pct).replace(" vs last year", "")}).`) : null,
    next_step: null,
    offer: (() => { const where = f.branch ? ` in ${f.branch}` : f.region ? ` in the ${f.region}` : f.channel ? ` in ${f.channel}` : "";
      const q = `Why did ${isRev ? "revenue" : "pieces"} ${g >= 0 ? "grow" : "fall"} ${PERIOD_EN[P]}${where}?`;
      return offer(hi, g >= 0 ? "Want me to see what's driving it?" : "Want me to see what's pulling it down?", q,
        g >= 0 ? "क्या मैं देखूँ कि बढ़त कहाँ से आई?" : "क्या मैं देखूँ कि गिरावट कहाँ से आई?", `${PERIOD_HI[P]}${f.branch || f.region || f.channel ? ` ${f.branch || f.region || f.channel} में` : ""} यह ${g >= 0 ? "बढ़त" : "गिरावट"} क्यों आई?`); })(),
    followups: hi ? ["यह क्यों बदला?", f.region ? "पूरी कंपनी का" : "सिर्फ दक्षिण", "महीना कैसे खत्म होगा?"]
      : ["Why did it move?", f.region || f.branch ? "Now overall" : "Only the South", P === "MTD" ? "And this year?" : "How did this month end?"],
  };
}

async function forecast(t, x, L) {
  const hi = L === "hi";
  const r = await t("month_end_forecast", { measure: x.measure, ...x.filters });
  const a = r.answer, isRev = x.measure === "revenue", at = where(x.filters, L);
  const sayV = (v) => (isRev ? moneySay(v, hi) : piecesSay(v, hi)), showV = (v) => (isRev ? moneyShow(v) : piecesShow(v));
  const mName = MONTHS[L][Number(a.month.slice(5)) - 1], done = a.days_gone >= a.days_in_month;
  const g = a.forecast_growth_vs_last_year_pct, left = a.days_in_month - a.days_gone;
  let say;
  if (done) say = hi ? `${at}${mName} पूरा हो गया: करीब ${sayV(a.so_far)}, पिछले साल के ${mName} से लगभग ${pctNum(g)} प्रतिशत ${g >= 0 ? "ज़्यादा" : "कम"}।`
    : cap(`${at}${mName} is closed: about ${sayV(a.so_far)}, ${g >= 0 ? "up" : "down"} roughly ${pctNum(g)} percent on last ${mName}.`);
  else say = hi ? `${at}इसी रफ़्तार से ${mName} करीब ${sayV(a.forecast_using_last_years_pattern)} पर खत्म होगा, पिछले साल से लगभग ${pctNum(g)} प्रतिशत ${g >= 0 ? "ज़्यादा" : "कम"}। अभी तक ${sayV(a.so_far)} हुआ है, ${left} दिन बाकी हैं।`
    : cap(`${at}at this pace ${mName} should end around ${sayV(a.forecast_using_last_years_pattern)}, about ${pctNum(g)} percent ${g >= 0 ? "above" : "below"} last year. We're at ${sayV(a.so_far)} so far, with ${left} day${left === 1 ? "" : "s"} to go.`);
  return {
    say,
    headline: done ? `${mName} closed at ${showV(a.so_far)}, ${pctShow(g)}` : `${mName} heading for about ${showV(a.forecast_using_last_years_pattern)} (${pctShow(g)})`,
    tiles: done
      ? [{ label: "Month total", value: showV(a.so_far), change: pctShow(g), tone: tone(g) }, { label: "Last year's month", value: showV(a.last_year_full_month), tone: "neutral" }]
      : [{ label: "So far", value: showV(a.so_far), tone: "neutral" }, { label: "Forecast (last year's pattern)", value: showV(a.forecast_using_last_years_pattern), change: pctShow(g), tone: tone(g) },
        { label: "Forecast (daily run-rate)", value: showV(a.forecast_using_daily_run_rate), tone: "neutral" }, { label: "Last year's full month", value: showV(a.last_year_full_month), tone: "neutral" }],
    chart: null, table: null, why: done ? null : "Two estimates: last year's end-of-month pattern scaled to this year's pace, and a flat daily run-rate.", next_step: null,
    offer: offer(hi, "Shall I check where we stand against target?", "How are we against this month's target?", "क्या टारगेट के मुकाबले देखूँ?", "इस महीने टारगेट के मुकाबले कैसे हैं?"),
    followups: hi ? ["टारगेट के मुकाबले कैसे हैं?", "इस साल अब तक कैसा रहा?"] : ["How are we against target?", "And this year so far?", "Which branches grew fastest this month?"],
  };
}

async function target(t, x, L) {
  const hi = L === "hi", P = x.period === "YTD" ? "YTD" : x.period === "QTD" ? "QTD" : "MTD";
  const r = await t("target_progress", { measure: x.measure, period: P, ...x.filters });
  const a = r.answer, at = where(x.filters, L), isRev = !/pieces/.test(a.measure);
  const sayV = (v) => (isRev ? moneySay(v.rupees ?? v, hi) : piecesSay(v.rupees ?? v, hi)), showV = (v) => (isRev ? moneyShow(v.rupees ?? v) : piecesShow(v.rupees ?? v));
  const pct = a.achievement_vs_whole_period_pct, left = a.days_left_in_period, asOf = r.receipt.data_as_of;
  const span = P === "MTD" ? (left === 0 ? monthOf(asOf, L) : hi ? "इस महीने" : "this month's") : P === "QTD" ? (hi ? "इस तिमाही" : "this quarter's") : (hi ? "इस साल" : "this year's");
  let say;
  if (hi) say = left === 0 ? `${at}${span} में टारगेट का ${pctNum(pct)} प्रतिशत हुआ: करीब ${sayV(a.achieved)}, टारगेट ${sayV(a.target_for_whole_period)} था।`
    : pct >= 100 ? `${at}${span} का टारगेट पार हो गया: ${pctNum(pct)} प्रतिशत, और ${left} दिन बाकी हैं।`
    : `${at}${span} टारगेट का ${pctNum(pct)} प्रतिशत हो गया है, ${left} दिन बाकी हैं। पूरा करने के लिए रोज़ करीब ${sayV(a.needed_per_day)} चाहिए।`;
  else say = left === 0 ? cap(`${at}${span} finished at ${pctNum(pct)} percent of the planning target: about ${sayV(a.achieved)} against ${sayV(a.target_for_whole_period)}.`)
    : pct >= 100 ? cap(`${at}we've already crossed ${span} planning target: ${pctNum(pct)} percent, with ${left} days still to go.`)
    : cap(`${at}we're at ${pctNum(pct)} percent of ${span} planning target, with ${left} days left. We need about ${sayV(a.needed_per_day)} a day to hit it.`);
  return {
    say,
    headline: `${pctNum(pct)}% of target: ${showV(a.achieved)} against ${showV(a.target_for_whole_period)}`,
    tiles: [{ label: "Target", value: showV(a.target_for_whole_period), tone: "neutral" }, { label: "Achieved", value: showV(a.achieved), tone: "neutral" },
      { label: "Achievement", value: `${IN(pct, 1)}%`, tone: pct >= 100 ? "good" : "bad" }, { label: "Needed per day", value: a.needed_per_day ? showV(a.needed_per_day) : "—", tone: "neutral" }],
    chart: null, table: null, why: "These are planning targets from the database, about 1% different from the dashboard's.", next_step: null,
    offer: pct < 100 && left > 0 && !x.filters.branch ? offer(hi, "Want to see which branches are furthest behind?", "Which branches are furthest behind this month's target?", "क्या देखूँ कौन सी ब्रांच सबसे पीछे है?", "इस महीने टारगेट में कौन सी ब्रांच सबसे पीछे हैं?") : null,
    followups: hi ? ["महीना कैसे खत्म होगा?", "बजट के मुकाबले कैसे हैं?"] : ["Are we above budget this year?", "Which branches are furthest behind?"],
  };
}

async function budget(t, x, L) {
  const hi = L === "hi", P = ["MTD", "QTD", "YTD"].includes(x.period) ? x.period : "YTD";
  const r = await t("budget_vs_actual", { period: P, ...x.filters });
  const a = r.answer.sales_revenue, at = where(x.filters, L), asOf = r.receipt.data_as_of;
  const pct = a.achievement_vs_budget_to_date_pct, gap = pct - 100, w = when(P, asOf, L);
  const say = hi ? `${at}${w} हम बजट से करीब ${pctNum(gap)} प्रतिशत ${gap >= 0 ? "आगे" : "पीछे"} हैं: ${moneySay(a.actual.rupees, true)}, बजट ${moneySay(a.budget_up_to_today.rupees, true)} था।`
    : cap(`${at}we're about ${pctNum(gap)} percent ${gap >= 0 ? "ahead of" : "behind"} budget ${w}: ${moneySay(a.actual.rupees)} against ${moneySay(a.budget_up_to_today.rupees)}.`);
  return {
    say,
    headline: `${IN(pct, 1)}% of budget ${span(P, asOf)}: ${moneyShow(a.actual.rupees)} against ${moneyShow(a.budget_up_to_today.rupees)}`,
    tiles: [{ label: "Actual revenue", value: moneyShow(a.actual.rupees), tone: "neutral" }, { label: "Budget to date", value: moneyShow(a.budget_up_to_today.rupees), tone: "neutral" },
      { label: "Achievement", value: `${IN(pct, 1)}%`, tone: gap >= 0 ? "good" : "bad" }, { label: "Difference", value: `${gap >= 0 ? "+" : "−"}${moneyShow(Math.abs(a.variance_vs_budget_to_date.rupees))}`, tone: gap >= 0 ? "good" : "bad" }],
    chart: { type: "bar", title: "Revenue against budget", unit: "₹ Cr", labels: ["Revenue"], series: [{ name: "Actual", values: [Math.round(cr(a.actual.rupees) * 100) / 100] }, { name: "Budget", values: [Math.round(cr(a.budget_up_to_today.rupees) * 100) / 100] }] },
    table: null, why: null, next_step: null,
    offer: offer(hi, gap >= 0 ? "Want to see which channels are ahead of budget?" : "Want to see which channels are behind budget?", `Which channels are ${gap >= 0 ? "ahead of" : "behind"} budget ${PERIOD_EN[P]}?`,
      gap >= 0 ? "क्या देखूँ कौन से चैनल बजट से आगे हैं?" : "क्या देखूँ कौन से चैनल बजट से पीछे हैं?", `${PERIOD_HI[P]} कौन से चैनल बजट से ${gap >= 0 ? "आगे" : "पीछे"} हैं?`),
    followups: hi ? ["टारगेट के मुकाबले इस महीने?", "इस साल रेवेन्यू कैसा है?"] : ["How are we against this month's target?", "How is revenue this year?"],
  };
}

async function rank(t, x, L) {
  const hi = L === "hi", P = x.period === "YTD" || x.period === "QTD" || x.period === "WEEK" ? x.period : "MTD";
  const r = await t("branch_rank", { period: P, measure: x.measure });
  const asOf = r.receipt.data_as_of, w = when(P, asOf, L);
  if (!r.answer.ranking) {
    const me = r.answer[0]; if (!me) return null;
    return {
      say: hi ? `${w} ग्रोथ में आपकी ब्रांच ${me.out_of} में ${me.your_rank} नंबर पर है, लगभग ${pctNum(me.your_growth_pct)} प्रतिशत ${me.your_growth_pct >= 0 ? "बढ़त" : "गिरावट"}।`
        : cap(`${w} you're ranked ${me.your_rank} out of ${me.out_of} branches on growth, in the ${me.band}, ${me.your_growth_pct >= 0 ? "up" : "down"} about ${pctNum(me.your_growth_pct)} percent.`),
      headline: `Rank ${me.your_rank} of ${me.out_of} on growth (${me.band})`,
      tiles: [{ label: "Your rank", value: `${me.your_rank} of ${me.out_of}`, tone: "neutral" }, { label: "Your growth", value: `${IN(me.your_growth_pct, 1)}%`, tone: tone(me.your_growth_pct) }],
      chart: null, table: null, why: null, next_step: null, followups: ["How is my branch doing this year?"],
    };
  }
  const list = r.answer.ranking.filter((y) => !x.filters.region || y.region === x.filters.region); if (list.length < 3) return null;
  const ord = x.worst ? [...list].reverse() : list, [a, b, c] = ord, last = ord.at(-1);
  const gs = (v) => `${v >= 0 ? "up" : "down"} about ${pctNum(v)} percent`;
  const past = P === "MTD" && monthDone(asOf);
  const say = hi ? `${w} ${x.worst ? "सबसे कमज़ोर" : "सबसे तेज़"} ${a.branch} रही, ${pctNum(a.growth_pct)} प्रतिशत ${a.growth_pct >= 0 ? "बढ़त" : "गिरावट"}; फिर ${b.branch} और ${c.branch}।`
    : x.worst ? cap(`${w}${x.filters.region ? ` in the ${x.filters.region}` : ""}, ${a.branch} ${past ? "was" : "is"} weakest, ${gs(a.growth_pct)}, then ${b.branch} and ${c.branch}. ${last.branch} ${past ? "led" : "leads"}, ${gs(last.growth_pct)}.`)
    : cap(`${w}${x.filters.region ? ` in the ${x.filters.region}` : ""}, ${a.branch} ${past ? "grew" : "is growing"} fastest, ${gs(a.growth_pct)}, then ${b.branch} and ${c.branch}. Slowest ${past ? "was" : "is"} ${last.branch}, ${gs(last.growth_pct)}.`);
  const shown = ord.slice(0, 12);
  return {
    say,
    headline: `${x.worst ? "Slowest" : "Fastest"}-growing branch ${span(P, asOf)}: ${a.branch} (${a.growth_pct > 0 ? "+" : ""}${IN(a.growth_pct, 1)}%)`,
    tiles: null,
    chart: { type: "hbar", title: `Branch growth in ${x.measure === "revenue" ? "revenue" : "pieces"}, ${whenTitle(P, asOf, true)} (%)`, unit: "%", labels: shown.map((y) => y.branch), series: [{ name: "Growth", values: shown.map((y) => y.growth_pct) }] },
    table: { columns: ["Rank", "Branch", "Region", "Growth"], rows: shown.map((y) => [String(y.rank), y.branch, y.region, `${y.growth_pct > 0 ? "+" : ""}${IN(y.growth_pct, 1)}%`]) },
    why: null, next_step: null,
    offer: x.worst
      ? offer(hi, `Shall I check why ${a.branch} is ${a.growth_pct < 0 ? "down" : "slow"}?`, `Why is ${a.branch} ${a.growth_pct < 0 ? "down" : "growing slowly"} ${PERIOD_EN[P]}?`, `क्या देखूँ ${a.branch} पीछे क्यों है?`, `${PERIOD_HI[P]} ${a.branch} पीछे क्यों है?`)
      : offer(hi, `Want to know what's driving ${a.branch}?`, `Why is ${a.branch} growing so fast ${PERIOD_EN[P]}?`, `क्या देखूँ ${a.branch} इतनी तेज़ क्यों बढ़ रही है?`, `${PERIOD_HI[P]} ${a.branch} इतनी तेज़ क्यों बढ़ रही है?`),
    followups: hi ? ["सबसे कमज़ोर ब्रांच?", "इस साल?"] : [x.worst ? "Which branches grew fastest?" : "Which branches are slowest?", P === "MTD" ? "And this year?" : "And this month?"],
  };
}

async function trend(t, x, L) {
  const hi = L === "hi", isRev = x.measure === "revenue";
  const r = await t("sales_trend", { measure: x.measure, months: x.months || 12, ...x.filters });
  const ms = r.answer.months.filter((m) => m.same_month_last_year != null).slice(-(x.months || 12)); if (ms.length < 3) return null;
  const val = (v) => (isRev ? Math.round(cr(v) * 100) / 100 : v), sayV = (v) => (isRev ? moneySay(v, hi) : piecesSay(v, hi));
  const best = ms.reduce((p, m) => (m.value > p.value ? m : p)), lastM = ms.at(-1), at = where(x.filters, L);
  const mn = (m) => MONTHS[L][Number(m.month.slice(5)) - 1];
  const g = lastM.growth_pct;
  const n = ms.length, up = ms.filter((m) => m.growth_pct > 0).length, span6 = x.months ? (hi ? `पिछले ${n} महीनों में` : `over the last ${n} months`) : (hi ? "इस साल" : "this year");
  const total = ms.reduce((a, m) => a + m.value, 0), totalLy = ms.reduce((a, m) => a + m.same_month_last_year, 0), tg = totalLy ? Math.round((total / totalLy - 1) * 1000) / 10 : 0;
  const say = x.months
    ? (hi ? `${at}${span6} करीब ${sayV(total)}, पिछले साल से लगभग ${pctNum(tg)} प्रतिशत ${tg >= 0 ? "ज़्यादा" : "कम"}; ${n} में से ${up} महीने बढ़त में रहे। सबसे अच्छा महीना ${mn(best)} रहा।`
      : cap(`${at}${span6} we did about ${sayV(total)}, ${tg >= 0 ? "up" : "down"} roughly ${pctNum(tg)} percent on last year, with ${up} of ${n} months growing. The best month was ${mn(best)}, at about ${sayV(best.value)}.`))
    : hi ? `${at}इस साल सबसे अच्छा महीना ${mn(best)} रहा, करीब ${sayV(best.value)}। ${mn(lastM)} पिछले साल से लगभग ${pctNum(g)} प्रतिशत ${g >= 0 ? "ज़्यादा" : "कम"} है।`
    : cap(`${at}the best month this year was ${mn(best)}, at about ${sayV(best.value)}. ${mn(lastM)} is ${g >= 0 ? "up" : "down"} roughly ${pctNum(g)} percent on last year.`);
  return {
    say,
    headline: x.months ? `${at.replace(/^In (the )?/, "").replace(/, $/, " ")}${isRev ? "revenue" : "pieces"}, last ${n} months: ${isRev ? moneyShow(total) : piecesShow(total)}, ${tg > 0 ? "+" : ""}${IN(tg, 1)}%`.replace(/^./, (c) => c.toUpperCase()) : `${isRev ? "Revenue" : "Pieces"} by month this year against last year`,
    tiles: x.months ? [{ label: `Last ${n} months`, value: isRev ? moneyShow(total) : piecesShow(total), change: pctShow(tg), tone: tone(tg) }, { label: "Months growing", value: `${up} of ${n}`, tone: up >= n / 2 ? "good" : "bad" }, { label: "Best month", value: `${short(best.month)} · ${isRev ? moneyShow(best.value) : piecesShow(best.value)}`, tone: "neutral" }] : null,
    table: x.months ? { columns: ["Month", "This year", "Last year", "Growth"], rows: ms.map((m) => [short(m.month), isRev ? moneyShow(m.value) : piecesShow(m.value), isRev ? moneyShow(m.same_month_last_year) : piecesShow(m.same_month_last_year), `${m.growth_pct > 0 ? "+" : ""}${IN(m.growth_pct, 1)}%`]) } : null,
    chart: { type: "line", title: `${isRev ? "Revenue" : "Pieces"} by month`, unit: isRev ? "₹ Cr" : "pieces", labels: ms.map((m) => short(m.month)),
      series: [{ name: "This year", values: ms.map((m) => val(m.value)) }, { name: "Last year", values: ms.map((m) => val(m.same_month_last_year)) }] },
    why: x.months && n < x.months ? `Last year's figures in the morning copy start in April ${Number(ms[0].month.slice(0, 4)) - 1}, so ${n} of the ${x.months} months can be compared.` : null, next_step: null,
    offer: offer(hi, `Want me to explain why ${mn(best)} was so strong?`, `Why was ${MONTHS.en[Number(best.month.slice(5)) - 1]} ${best.month.slice(0, 4)} so strong${x.filters.branch ? ` in ${x.filters.branch}` : ""}?`,
      `क्या बताऊँ ${mn(best)} इतना अच्छा क्यों रहा?`, `${mn(best)} इतना अच्छा क्यों रहा?`),
    followups: hi ? ["इस साल अब तक कैसा रहा?"] : ["How is revenue this year?", "Why was October so strong?"],
  };
}

async function yesterday(t, x, L) {
  const hi = L === "hi";
  const r = await t("daily_sales", { measure: x.measure, days: 7, ...x.filters });
  const a = r.answer, day = a.days.find((d) => d.date === a.yesterday) || a.days.filter((d) => !d.in_progress).at(-1); if (!day) return null;
  const isRev = x.measure === "revenue", sayV = (v) => (isRev ? moneySay(v, hi) : piecesSay(v, hi)), showV = (v) => (isRev ? moneyShow(v) : piecesShow(v));
  const wd = DAYS[L][D(day.date).getUTCDay()], dn = D(day.date).getUTCDate(), at = where(x.filters, L), g = day.vs_last_week_pct;
  const comp = g == null ? "" : hi ? `, पिछले ${wd} से लगभग ${pctNum(g)} प्रतिशत ${g >= 0 ? "ज़्यादा" : "कम"}` : `, ${g >= 0 ? "up" : "down"} about ${pctNum(g)} percent on last ${wd}`;
  const say = hi ? `${at}कल, ${wd} ${dn} तारीख को, करीब ${sayV(day.value)} की बिक्री हुई${comp}।` : cap(`${at}yesterday, ${wd} the ${dn}${[, "st", "nd", "rd"][dn % 10 > 3 || Math.floor(dn / 10) === 1 ? 0 : dn % 10] || "th"}, we billed about ${sayV(day.value)}${comp}.`);
  return {
    say,
    headline: `${wd} ${dn} ${monthOf(day.date, "en").slice(0, 3)}: ${showV(day.value)}${g == null ? "" : `, ${g > 0 ? "+" : ""}${IN(g, 1)}% vs last ${DAYS.en[D(day.date).getUTCDay()]}`}`,
    tiles: [{ label: "Yesterday", value: showV(day.value), tone: "neutral" }, { label: "Same weekday last week", value: day.same_weekday_last_week ? showV(day.same_weekday_last_week) : "—", change: g == null ? "" : `${g > 0 ? "+" : ""}${IN(g, 1)}%`, tone: tone(g) },
      { label: "Same date last year", value: day.same_date_last_year ? showV(day.same_date_last_year) : "—", tone: "neutral" }],
    chart: { type: "bar", title: "Last 7 days", unit: isRev ? "₹ Cr" : "pieces", labels: a.days.map((d) => `${DAYS.en[D(d.date).getUTCDay()].slice(0, 3)} ${D(d.date).getUTCDate()}`),
      series: [{ name: "This week", values: a.days.map((d) => (isRev ? Math.round(cr(d.value) * 100) / 100 : d.value)) }, { name: "Week before", values: a.days.map((d) => (isRev ? Math.round(cr(d.same_weekday_last_week || 0) * 100) / 100 : d.same_weekday_last_week || 0)) }] },
    table: null, why: null, next_step: null,
    offer: offer(hi, "Want the last 7 days too?", "How were sales in the last 7 days?", "क्या पिछले 7 दिन भी बताऊँ?", "पिछले 7 दिनों में बिक्री कैसी रही?"),
    followups: hi ? ["पिछले 7 दिन कैसे रहे?"] : ["How were the last 7 days?", "How will this month end?"],
  };
}
const MAKERS = { summary, forecast, target, budget, rank, trend, yesterday };
const TOOLS_FOR = { summary: ["sales_summary", "why_did_it_move"], forecast: ["month_end_forecast"], target: ["target_progress"], budget: ["budget_vs_actual"], rank: ["branch_rank"], trend: ["sales_trend"], yesterday: ["daily_sales"] };

// ---------- running the certified tools in this process ----------
const handlers = new Map();
function toolsFor(keyId) {
  if (!handlers.has(keyId)) {
    const h = {}, srv = { registerTool: (n, _d, fn) => { h[n] = fn; } }, key = loadKey(keyId);
    if (key.role === "owner" || key.toolset === "sales") { registerCertified(srv, key); registerInsight(srv, key); }
    handlers.set(keyId, h);
  }
  return handlers.get(keyId);
}

/** Answers a question, or returns { miss } when the model should. */
export async function answer({ key, question, lang = "en-IN", last = null, allowed = null }) {
  const t0 = Date.now();
  const L = lang === "hi-IN" ? "hi" : lang === "en-IN" || !lang ? "en" : null;
  if (!L) return { miss: "language" };
  if (!local.localInfo()) return { miss: "no copy" };
  // Only a fresh copy: an old one would give yesterday's numbers, and the live database is too slow for this lane.
  if (!local.localIsFresh() && !process.env.VAANI_FAST_ANY_COPY) return { miss: "copy not fresh" };
  const x = understand(question, last);
  if (!x) return { miss: "not understood" };
  const h = toolsFor(key), trace = [], receipts = [];
  if (TOOLS_FOR[x.intent].some((n) => !h[n] || (allowed && !allowed.includes(n)))) return { miss: "not allowed" };
  const t = async (name, args) => {
    const out = await h[name](args), text = out.content?.[0]?.text || "";
    if (out.isError) throw new Error(text);
    const j = JSON.parse(text);
    if (j.blocked) throw Object.assign(new Error(j.reason), { blocked: true });
    trace.push({ name, input: args, result: text.slice(0, 4000) });
    if (j.receipt) { const { rules: _r, ...r } = j.receipt; receipts.push(r); }
    return j;
  };
  try {
    turn++;
    const spec = await MAKERS[x.intent](t, x, L);
    if (!spec) return { miss: "nothing to say" };
    if (L === "hi") spec.headline = spec.say.split("।")[0] + "।";
    spec.say = spec.say.replace(/\b(?:about|roughly|around|nearly) (just under|just over|about) /g, "$1 ").replace(/\s+/g, " ").trim();
    return { spec, receipts, tools: trace, intent: x, ms: Date.now() - t0 };
  } catch (e) { return { miss: e.blocked ? "blocked" : "error", error: String(e.message || e).slice(0, 300) }; }
}

if (process.argv.includes("--serve")) {
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    let req; try { req = JSON.parse(line); } catch { return; }
    const out = await answer(req).catch((e) => ({ miss: "error", error: String(e.message || e) }));
    process.stdout.write(JSON.stringify({ id: req.id, ...out }) + "\n");
  });
  // Names come from the copy; a refreshed copy may add some.
  setInterval(() => { NAMES = null; }, 3600 * 1000).unref();
}
