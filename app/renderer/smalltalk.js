// Greetings and social talk, answered at once the way a person would ("Good morning" → "Very good morning! How
// can I help you today?"), instead of "Let me check that" and a trip to the brain. Only a whole sentence that is
// social counts; "Good morning, how were sales yesterday?" is a question, which gets the greeting back first
// (opener) and then the answer. Plain functions, shared by the screen (renderer.js) and the tests.
(function (root) {
  const clean = (s) => String(s || "").toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{M}\p{N}'\s]/gu, " ").replace(/\s+/g, " ").trim();
  // Words people put in front without meaning anything ("okay so hi", "actually hello"), and calling Vaani by name.
  const LEAD = /^((ok|okay|so|um+|uh+|hmm+|actually|achu|well|oh|yeah|haan|arey|are|accha|acha|ji|जी|अच्छा)\s+)+/;
  const NAME = /(^|\s)(vaani|vani|bani|vaany|वाणी|वानी)(?=\s|$)/g;
  const strip = (s) => clean(s).replace(NAME, " ").replace(/\s+/g, " ").trim().replace(LEAD, "").trim();

  const TIME = /^(very\s+)?good\s+(morning|afternoon|evening|night|day)\b/;
  const HELLO = /^(hi+|hello+|hey+|hiya|namaste|namaskar|नमस्ते|नमस्कार|सुप्रभात|शुभ प्रभात|राम राम)(?=\s|$)/;
  const HOW = /^(how are you( doing| today)?|how r u|how are things|how is it going|how's it going|how is going|how it's going|how are you doing today|how have you been|how do you do|what's up|whats up|sup|kaise ho|kaisi ho|kaise hain|kaisi hain|आप कैसे हैं|आप कैसी हैं|कैसे हो|कैसी हो|क्या हाल है|सब ठीक है|सब ठीक)(?=\s|$)/;
  // After Vaani asked "how are you?", a bare "good" or "great" is the answer; otherwise it is just "nice".
  const FINE = /^(i'm |i am |am |all |)(good|fine|great|well|doing (well|good|great|fine)|not bad|very good|very well|all good|good good|wonderful|excellent)( thanks?( you)?| thank you)?( and you| what about you| how about you)?$|^(मैं )?(ठीक|बढ़िया|अच्छा|अच्छी) (हूँ|हूं)$|^(theek|thik|badhiya) (hoon|hu|hun)$/;
  const WHO = /^(who are you|what('s| is) your name|what are you|what can you do|tell me about yourself|introduce yourself|तुम कौन हो|आप कौन हैं|आपका नाम क्या है)$/;
  const NICE = /^(great|nice|cool|perfect|awesome|wonderful|excellent|super|good|very good|that's great|that's good|sounds good|got it|alright|all right|fine|wow|बढ़िया|अच्छा|ठीक है)$/;

  const pick = (list, n) => list[(n == null ? Math.floor(Math.random() * list.length) : n) % list.length];
  const partOfDay = (h) => h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";

  /** The greeting at the start of a sentence, said back: "very good morning", "hello". Null if there is none. */
  function greetingBack(t, hour, hi) {
    const m = t.match(TIME);
    if (m) {
      const p = m[2];
      if (hi) return p === "morning" ? "सुप्रभात!" : "नमस्ते!";
      if (p === "night") return "Good night!";
      if (p === "day") return "Good day to you too!";
      return `Very good ${p}!`;
    }
    if (HELLO.test(t)) {
      const after = t.replace(HELLO, "").trim();
      if (TIME.test(after)) return greetingBack(after, hour, hi); // "hi, good morning" gets "very good morning"
      const w = t.match(HELLO)[1];
      if (/प्रभात/.test(w)) return "सुप्रभात!";
      if (hi) return "नमस्ते!";
      return /^(namaste|namaskar)/.test(w) ? "Namaste!" : /^hey/.test(w) ? "Hey there!" : `Hello! Good ${partOfDay(hour)}.`;
    }
    return null;
  }

  /**
   * A reply for a sentence that is only social, or null for anything else.
   * opts: {lang: "en-IN"|"hi-IN", hour, after (the kind of Vaani's last small-talk reply), n (fixes the wording, for tests)}
   * Returns {kind, say}: kind is greet, how, fine, who, nice, night.
   */
  function reply(text, opts = {}) {
    const hi = opts.lang === "hi-IN", hour = opts.hour ?? new Date().getHours(), n = opts.n;
    let t = strip(text);
    if (!t) return null;
    if (t.split(" ").length > 12) return null; // a long sentence is a question, not small talk
    const help = hi ? pick(["बताइए, आज मैं आपकी क्या मदद करूँ?", "कहिए, क्या देखना है?"], n) : pick(["How can I help you today?", "What can I do for you today?", "What would you like to look at today?"], n);
    // "Good morning", "hi", "good morning Vaani, how are you?"
    const back = greetingBack(t, hour, hi);
    if (back) {
      const rest = t.replace(TIME, "").replace(HELLO, "").trim().replace(TIME, "").trim().replace(/^(there|again|everyone|all|ji|sir|madam|ma'am|to you|dear)\b/, "").trim();
      if (/^good night$/.test(back.toLowerCase().replace("!", "")) && !rest) return { kind: "night", say: hi ? "शुभ रात्रि! कल मिलते हैं।" : "Good night! Take care, talk to you tomorrow." };
      if (!rest) return { kind: "greet", say: `${back} ${help}` };
      if (HOW.test(rest) && !rest.replace(HOW, "").trim()) return { kind: "how", say: hi ? `${back} मैं बिल्कुल ठीक हूँ, धन्यवाद। आप कैसे हैं?` : `${back} I'm doing well, thank you. How are you?` };
      return null; // a greeting and then a real question: the brain answers it (opener says the greeting back first)
    }
    if (HOW.test(t) && !t.replace(HOW, "").trim()) return { kind: "how", say: hi ? "मैं बिल्कुल ठीक हूँ, पूछने के लिए धन्यवाद! आप कैसे हैं?" : pick(["I'm doing well, thank you for asking! How about you?", "All good here, thanks! How are you doing?"], n) };
    const bare = !/^(i'm|i am|am|all|doing)\b/.test(t) && !/(thank|you)/.test(t) && !/(हूँ|हूं|hoon|hu|hun)$/.test(t);
    if (FINE.test(t) && !(bare && opts.after !== "how")) return { kind: "fine", say: hi ? "यह सुनकर अच्छा लगा! बताइए, आज क्या देखना है?" : `Glad to hear that! ${help}` };
    if (WHO.test(t)) return { kind: "who", say: hi ? "मैं वाणी हूँ, आपकी कंपनी के आंकड़ों की साथी। जैसे पूछिए, कल की बिक्री कैसी रही?" : "I'm Vaani. I keep an eye on your company's numbers and tell you what needs attention. Just ask, like how did sales go yesterday?" };
    if (/^(ok|okay|ok then|okay then)$/.test(t)) return { kind: "nice", say: hi ? "जी! और कुछ?" : "Sure. Anything else?" };
    if (NICE.test(t)) return { kind: "nice", say: hi ? "जी! और कुछ?" : pick(["Great! Anything else?", "Glad that helps. Anything else?"], n) };
    return null;
  }

  /** For a question that opens with a greeting: what to say back while the answer is being worked out. */
  function opener(text, opts = {}) {
    const hi = opts.lang === "hi-IN", t = strip(text);
    const back = greetingBack(t, opts.hour ?? new Date().getHours(), hi);
    if (!back || /night/i.test(back)) return null;
    return `${back} ${hi ? "एक पल, देखती हूँ।" : "Let me check that for you."}`;
  }

  /** The question without the greeting in front, once Vaani has said the greeting back ("Good morning Vaani, how
   *  were sales?" → "how were sales?"), so the answer does not greet a second time. */
  function withoutGreeting(text) {
    const GREET = /^\s*((ok|okay|so|actually|well|hey|hi+|hello+|namaste|namaskar|नमस्ते|नमस्कार|सुप्रभात|(very\s+)?good\s+(morning|afternoon|evening|day)|vaani|vani|वाणी|there|ji)[\s,.!-]*)+/i;
    const rest = String(text || "").replace(GREET, "");
    return rest.trim() ? rest.charAt(0).toUpperCase() + rest.slice(1) : String(text || "");
  }

  const api = { reply, opener, strip, withoutGreeting };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.SmallTalk = api;
})(typeof window !== "undefined" ? window : globalThis);
