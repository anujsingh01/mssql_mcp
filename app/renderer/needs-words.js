// What a person says about the questions Voice to Tick's agents ask them: "what needs me" to hear them, then
// "yes", "no", "the second one", a name such as "Priya", "next" to skip, "again" or "stop". Turned into an
// answer key, and the questions turned into sentences to read out. Shared by the screen and the tests.
(function (root) {
  const norm = (s) => String(s || "").toLowerCase().normalize("NFC").replace(/’/g, "'").replace(/[^\p{L}\p{M}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  const tokens = (s) => norm(s).split(" ").filter(Boolean);
  /** Drops "okay", "so", "please" and the like around a short command. */
  const bare = (s) => norm(s).replace(/^((so|ok|okay|um|uh|and|now|hey|vaani|please|then) )+/, "").replace(/( (please|then|thanks|thank you))+$/, "");

  // Clearly about the agents' questions; "which branch needs my attention" stays a question about the numbers.
  const ASK = [
    /^(what|anything|is there anything|does anything|show me what|tell me what|read me what|read out what|read what)( else)?( that| which)?( still)? (needs?|is waiting for|are waiting for|waiting for|is waiting on|waiting on|waits for) (me|my (answer|answers|decision|decisions|reply|approval|okay|ok))( from me)?( today| now)?$/,
    /^((show|open|read)( me)?( out)?( the)? )?(needs you|my questions|my decisions|questions for me|decisions for me|any questions for me|any decisions for me|anything for me)( today| now)?$/,
    /^(मेरे लिए क्या (है|बाकी है)|मुझसे क्या पूछना है|मेरे लिए कोई सवाल है)$/,
  ];
  const wantsNeeds = (text) => { const t = bare(text).replace(/\bwhat's\b/g, "what is"); return ASK.some((r) => r.test(t)); };

  const SKIP = /^(next|next one|next question|skip|skip it|skip this|skip that|skip this one|later|not now|pass|move on|अगला|आगे|बाद में)$/;
  const STOP = /^(stop|that's all|that is all|enough|done|i'm done|i am done|cancel|never mind|nothing else|बस|रहने दो)$/;
  const AGAIN = /^(repeat|repeat that|again|say again|say that again|come again|pardon|sorry|what|what was that|फिर से|दोबारा)$/;
  const YES = new Set(["yes", "yeah", "yep", "yup", "ya", "sure", "ok", "okay", "fine", "correct", "haan", "han", "हाँ", "हां", "जी", "ठीक"]);
  const NO = new Set(["no", "nope", "nah", "nahi", "nahin", "नहीं", "ना", "don't", "dont"]);
  const NOT = new Set(["don't", "dont", "not", "never"]);
  const ORDINAL = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3, fifth: 4, "5th": 4, पहला: 0, पहले: 0, दूसरा: 1, दूसरे: 1, तीसरा: 2, तीसरे: 2 };
  const NUMBER = { one: 0, "1": 0, two: 1, "2": 1, three: 2, "3": 2, four: 3, "4": 3, five: 4, "5": 4 };
  // Words in answer labels that do not tell one answer from another ("Give it to Priya" is about Priya).
  const FILLER = new Set(["it", "to", "the", "a", "an", "with", "for", "of", "and", "or", "as", "me", "please", "give", "now", "on", "at", "in", "is", "this", "that"]);
  const same = (said, word) => said === word || (word.length >= 3 && said.startsWith(word)); // "monday" is "Mon"

  /**
   * Which answer the person meant: { key, label, index }, or { skip }, { stop }, { again }; null when unclear.
   * A name or a word from an answer wins, then "first"/"second", then yes (the first answer) or no (the last,
   * which always leaves things as they are). Anything unclear is null: Vaani asks again rather than guess.
   */
  function heardChoice(text, options) {
    const opts = Array.isArray(options) ? options : [];
    const pick = (i) => (i >= 0 && i < opts.length ? { key: opts[i].key, label: opts[i].label, index: i } : null);
    const b = bare(text);
    if (!b) return null;
    const exact = opts.findIndex((o) => norm(o.label) === b);
    if (exact >= 0) return pick(exact);
    if (SKIP.test(b)) return { skip: true };
    if (STOP.test(b)) return { stop: true };
    if (AGAIN.test(b)) return { again: true };
    const said = tokens(b);
    // Words of each answer the person said. "Don't accept" or "not Priya" do not count for that answer, and
    // "do not give it to Priya" is unclear: better to ask again than to give the task to Priya.
    const hits = opts.map((o) => {
      let n = 0, unsure = false;
      for (const w of tokens(o.label).filter((x) => !FILLER.has(x) && !/^\d+$/.test(x))) {
        const i = said.findIndex((s) => same(s, w));
        if (i < 0 || (i > 0 && NOT.has(said[i - 1]))) continue;
        if (said.slice(0, i).some((s) => NOT.has(s))) unsure = true;
        n++;
      }
      return { n, unsure };
    });
    const best = Math.max(0, ...hits.map((h) => h.n));
    if (best > 0 && hits.filter((h) => h.n === best).length === 1) { const i = hits.findIndex((h) => h.n === best); return hits[i].unsure ? null : pick(i); }
    const yes = said.some((w) => YES.has(w)) || /\b(go ahead|do it)\b|ठीक है|जी हाँ/.test(b), no = said.some((w) => NO.has(w)) || /\b(do not|leave it)\b/.test(b);
    const ord = [...new Set(said.filter((w) => w in ORDINAL).map((w) => ORDINAL[w]).concat(said.includes("last") ? [opts.length - 1] : []))];
    if (ord.length === 1) return pick(ord[0]);
    if (ord.length > 1) return null;
    // A bare number ("two", "option three") counts only without yes or no: "no one" means no.
    const num = yes || no ? [] : [...new Set(said.filter((w) => w in NUMBER).map((w) => NUMBER[w]))];
    if (num.length === 1 && said.length <= 3) return pick(num[0]);
    if (yes && !no) return pick(0);
    if (no && !yes) return pick(opts.length - 1);
    return null;
  }

  const quote = (s) => `“${s}”`;
  /** The answers, said the way a person can answer them. */
  function choicesSpoken(item) {
    const o = item.options.map((x) => x.label);
    if (o.length === 1) return `Say ${quote(o[0])}, or next to skip it.`;
    if (o.length === 2) return `Say yes for ${quote(o[0])}, or no for ${quote(o[1])}. Or say next.`;
    return `Say ${o.slice(0, -1).map(quote).join(", ")}, or no for ${quote(o[o.length - 1])}. Or say next.`;
  }
  /** One question read out: how many there are (first time), the question, a short detail, and the answers. */
  function readOut(item, { first = false, left = 1 } = {}) {
    const lead = first ? (left === 1 ? "One thing needs you." : `${left} things need you. First:`) : "Next:";
    const parts = [lead, item.question];
    if (item.detail && item.detail.length <= 220) parts.push(item.detail); // a longer detail stays on the screen
    if (item.kind === "mailbox") parts.push("The button to connect it is on your screen.");
    parts.push(choicesSpoken(item));
    return parts.join(" ");
  }

  const api = { wantsNeeds, heardChoice, readOut, choicesSpoken };
  if (typeof module === "object" && module.exports) module.exports = api; else root.NeedsWords = api;
})(typeof window !== "undefined" ? window : globalThis);
