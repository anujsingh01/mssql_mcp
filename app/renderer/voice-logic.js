// How Vaani tells the person's words apart from its own voice coming back through the speakers, and when the
// person is really cutting in. Plain functions, shared by the screen (renderer.js) and the tests.
(function (root) {
  const words = (s) => String(s || "").toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  // Speech often hears its own voice slightly wrong ("achieve" for "achievement", "ventures" for "venture"),
  // so words that share their start, or differ by one letter, count as the same word.
  function near(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return diff + (a.length - i) + (b.length - j) <= 1;
  }
  const same = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) || (a.length >= 5 && b.length >= 5 && near(a, b));
  const counts = (w) => w.length > 2 && !/^\d/.test(w); // short words and numbers (written as digits) prove nothing
  function isEcho(w, heardWords) { return heardWords.some((h) => same(w, h)); }
  /** Words the person said that Vaani did not. */
  function novelWords(text, heard) { const hw = words(heard); return words(text).filter((w) => counts(w) && !isEcho(w, hw)); }
  const STOP = /^(stop|wait|ruko|bas|रुको|बस)\b/i;
  /** While Vaani is talking: is this the person cutting in, rather than Vaani hearing itself? */
  function isCuttingIn(text, heard, enough = 3) {
    const n = novelWords(text, heard);
    if (n.length >= enough) return true;
    const t = String(text || "").trim();
    return STOP.test(t) && !isEcho(words(t)[0], words(heard));
  }
  /** Drops Vaani's own words picked up before the person started. The echo follows Vaani's sentence in order, so
   *  the text is matched word by word along what Vaani said; where that stops, the person's own words begin.
   *  What is left counts only if it has a word Vaani did not say. */
  function stripEcho(text, heard) {
    const toks = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!String(heard || "").trim()) return toks.join(" ");
    const hw = words(heard);
    const isNew = (t) => { const k = words(t)[0]; return !!k && counts(k) && !isEcho(k, hw); };
    let i = 0, at = -1;
    for (; i < toks.length; i++) {
      const k = words(toks[i])[0]; if (!k) continue;
      let found = -1;
      for (let j = at < 0 ? 0 : at + 1; j < (at < 0 ? hw.length : Math.min(hw.length, at + 5)); j++) if (same(k, hw[j])) { found = j; break; }
      if (found < 0) break;
      at = found;
    }
    const rest = i >= 2 ? toks.slice(i) : toks; // one stray matching word is not an echo
    // Mostly Vaani's own words, with only a word or two heard wrong, is still its echo.
    const counted = rest.map((t) => words(t)[0]).filter((k) => k && counts(k)), fresh = counted.filter((k) => !isEcho(k, hw));
    if (fresh.length < 3 && fresh.length < counted.length * 0.25) return "";
    return fresh.length ? rest.join(" ") : "";
  }
  // Spoken answers stay short, like a person talking: about fifty words in all. Whole sentences only; whatever
  // does not fit stays on the screen. "already" is how many words of this answer were spoken before.
  const SPOKEN_WORDS = 50;
  /** Numbers as a person says them, whatever the brain wrote: "47.7 percent" → "about 48 percent",
   *  "647.32 crore" → "about 647 crore", "3.46 crore" → "3.5 crore". */
  function earNumbers(text) {
    const near = (pre) => /\b(about|around|roughly|nearly|almost|just|over|under|some|करीब|लगभग)\s*$/i.test(pre);
    return String(text || "")
      .replace(/(^|[^\d.,])(\d+)\.(\d+)(\s*)(percent|per cent|%|प्रतिशत)/gi, (m, pre, a, b, sp, u) => {
        const v = Number(`${a}.${b}`); const r = v >= 10 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toString();
        return `${pre}${near(pre) || r === `${a}.${b}` ? "" : "about "}${r}${sp}${u}`;
      })
      .replace(/(^|[^\d.,])(\d[\d,]*)\.(\d+)(\s*)(crore|lakh|करोड़|लाख)/gi, (m, pre, a, b, sp, u) => {
        const v = Number(`${a.replace(/,/g, "")}.${b}`); if (v < 10) return `${pre}${(Math.round(v * 10) / 10)}${sp}${u}`;
        return `${pre}${near(pre) ? "" : "about "}${Math.round(v).toLocaleString("en-IN")}${sp}${u}`;
      });
  }
  function spoken(text, already = 0) {
    text = earNumbers(text);
    const out = []; let n = already;
    for (const p of String(text || "").split(/(?<=[.!?।])\s+/).filter(Boolean)) {
      const w = p.trim().split(/\s+/).length;
      if ((out.length || already) && n + w > SPOKEN_WORDS) return { text: out.join(" "), cut: true, words: n };
      out.push(p.trim()); n += w;
    }
    return { text: out.join(" "), cut: false, words: n };
  }
  const api = { words, same, novelWords, isCuttingIn, stripEcho, spoken, earNumbers, SPOKEN_WORDS };
  root.VoiceLogic = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
