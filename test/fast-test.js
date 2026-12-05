// The fast lane: everyday questions are understood and answered from the morning copy without the model; anything
// else (why, customers, products, last month, small talk) is left to the model. Needs the company's morning copy.
process.env.VAANI_COMPANY ||= "ttk-prestige";
const { understand, answer } = await import("../src/fast.js");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`   FAIL  ${name}${detail ? "  — " + detail : ""}`); } };
const u = (q, last) => understand(q, last);

check("“How is revenue this year compared with last year?” is a year-so-far summary", u("How is revenue doing this year compared with last year?")?.intent === "summary" && u("How is revenue doing this year compared with last year?")?.period === "YTD");
check("“How were sales in the last 7 days?” is a week", u("How were sales in the last 7 days?")?.period === "WEEK");
check("“How will revenue end this month?” is a forecast", u("How will revenue end this month?")?.intent === "forecast");
check("“How much do I need per day to hit this month's target?” is target progress", u("How much do I need per day to hit this month's target?")?.intent === "target");
check("“Are we above or below budget this year?” is budget", u("Are we above or below budget this year?")?.intent === "budget");
check("“Which branch is growing fastest?” is a branch ranking", u("Which branch is growing fastest this month?")?.intent === "rank");
check("“Which branches are slowest?” ranks from the bottom", u("which branches are slowest?")?.worst === true);
check("“Chennai this month” is Chennai's summary", u("Chennai this month")?.filters.branch === "Chennai");
check("Hindi: “इस साल रेवेन्यू पिछले साल के मुकाबले कैसा है?” is understood", u("इस साल रेवेन्यू पिछले साल के मुकाबले कैसा है?")?.period === "YTD");
const last = u("How is revenue doing this year compared with last year?");
check("“only the South” keeps the year and adds the South", (() => { const x = u("now only the south", last); return x?.filters.region === "South" && x.period === "YTD"; })());
check("“and pieces?” keeps the year and switches to pieces", (() => { const x = u("and pieces?", last); return x?.measure === "quantity" && x.period === "YTD"; })());
check("“सिर्फ दक्षिण” is the South in Hindi", u("सिर्फ दक्षिण", last)?.filters.region === "South");
for (const q of ["Why did revenue move this quarter, by channel?", "How is Moonstone Ventures doing this year?", "Which products are about to run out?",
  "what about last month?", "hello", "what is ARD", "what was the revenue of Chennai last year", "give ravi the two biggest ones to check by friday",
  "Give me my morning brief: revenue and pieces this month against last year, the biggest mover by channel, and anything the watchdog flags."])
  check(`Left to the model: “${q}”`, u(q, last) === null);

check("“now only Chennai” after a question the fast lane did not answer goes to the model", u("now only Chennai", null) === null);
check("“Chennai this month” on its own is still answered fast", u("Chennai this month", null)?.filters.branch === "Chennai");
check("“जयपुर ब्रांच में पिछले 6 महीने की सेल्स और ग्रोथ मॉडल दिखाओ” is Jaipur's last 6 months", (() => { const x = u("जयपुर ब्रांच में पिछले 6 महीने की सेल्स और ग्रोथ मॉडल दिखाओ"); return x?.intent === "trend" && x.months === 6 && x.filters.branch === "Jaipur"; })());
check("“Jaipur branch mein pichle 6 mahine ki sales aur growth dikhao” (Hindi in English letters) is understood", u("Jaipur branch mein pichle 6 mahine ki sales aur growth dikhao")?.months === 6);
check("“Show Jaipur sales for the last 6 months” is a 6-month trend", u("Show Jaipur sales for the last 6 months")?.months === 6);
check("“why did Jaipur grow in the last 6 months” goes to the model", u("why did Jaipur grow in the last 6 months") === null);
check("A sentence cut short (“How is revenue doing in the South, this”) is never answered instantly", u("How is revenue doing in the South, this") === null && u("show me sales for the last") === null);
check("A period word that was not understood (“South Quarter”) is never answered with a default period", u("How is revenue doing in the South Quarter") === null && u("revenue for the month") === null);
check("“compared with last year” and “per day” do not count as unclear periods", !!u("How is revenue this year compared with last year?") && !!u("How much do I need per day to hit this month's target?"));
const r = await answer({ key: "owner", question: "How is revenue doing this year compared with last year?", lang: "en-IN" });
check("A fast answer comes back in under a second with a spoken line, tiles and a receipt", r.spec && r.ms < 1000 && r.spec.say && r.spec.tiles.length && r.receipts.length, r.miss || `${r.ms} ms`);
check("The spoken line is short (at most 45 words) and uses words, not symbols", r.spec && r.spec.say.split(/\s+/).length <= 45 && !/[₹%]/.test(r.spec.say), r.spec?.say);
check("A fast answer offers one next step, with the question to ask on a yes", !!(r.spec?.offer?.say && r.spec.offer.ask && /\?$/.test(r.spec.offer.say)), JSON.stringify(r.spec?.offer));
const h = await answer({ key: "owner", question: "इस साल रेवेन्यू कैसा है?", lang: "hi-IN" });
check("A Hindi question gets a Hindi spoken answer", /[\u0900-\u097F]/.test(h.spec?.say || ""), h.spec?.say || h.miss);
const b = await answer({ key: "branch-chennai", question: "how is the south doing this month", lang: "en-IN" });
check("A branch key asking about a whole region is left to the model (which explains the key)", !!b.miss, JSON.stringify(b).slice(0, 120));
const ta = await answer({ key: "owner", question: "How is revenue this year?", lang: "ta-IN" });
check("Languages without fast wording go to the model", ta.miss === "language");
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
