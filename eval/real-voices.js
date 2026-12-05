// Plays real people's recordings into Vaani and scores them: what was heard, how it was answered, how fast.
//   node eval/real-voices.js [folder] [--play]
// folder (default ~/Documents/Vaani recordings): audio files (m4a, mp3, wav, aiff, caf, mp4), in sub-folders per
// person if you like. What each person meant to ask goes in expected.csv in the same folder ("file,text" per line,
// e.g. ravi_01,How are sales in Chennai this month) or in a .txt next to the recording.
// Quick (default): Whisper on this Mac hears each recording and the words are typed into Vaani (hearing and answers).
// --play: each recording is played through the speakers into Vaani's microphone, like a person speaking (also timing;
// Vaani's own voice is off so it cannot hear itself).
// Needs Vaani open with its debug port (open -n ~/Applications/Vaani.app --args --remote-debugging-port=9333).
// Writes eval/results/real-voices-<date>.json; eval/real-voices-report.py turns it into a PDF.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2), play = args.includes("--play");
const folder = args.find((a) => !a.startsWith("--")) || path.join(os.homedir(), "Documents", "Vaani recordings");
const LOG = path.join(os.homedir(), "Library/Application Support/Vaani/vaani.log");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vaani-real-"));
const cdp = (js, ms = 150000) => execFileSync(process.execPath, [path.join(root, "eval/live/cdp.mjs"), js], { encoding: "utf8", timeout: ms }).trim();
const AUDIO = /\.(m4a|mp3|wav|aiff?|caf|mp4|aac)$/i, SKIPPED = /\.(opus|ogg|oga|webm|amr)$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the recordings and what each person meant to ask ----------
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)])); }
if (!fs.existsSync(folder)) { console.log(`No folder ${folder}. Put the recordings there, or give the folder as the first argument.`); process.exit(1); }
const files = walk(folder), expected = {};
for (const f of files.filter((x) => /expected\.csv$/i.test(x)))
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) { const m = line.match(/^\s*"?([^",]+)"?\s*,\s*"?(.*?)"?\s*$/); if (m && !/^file$/i.test(m[1])) expected[m[1].replace(AUDIO, "").toLowerCase()] = m[2]; }
const recordings = files.filter((f) => AUDIO.test(f)).sort();
const skipped = files.filter((f) => SKIPPED.test(f)).map((f) => path.relative(folder, f));
const meant = (f) => { const base = path.basename(f).replace(AUDIO, ""); const txt = f.replace(AUDIO, ".txt"); return expected[base.toLowerCase()] || (fs.existsSync(txt) ? fs.readFileSync(txt, "utf8").trim() : ""); };
const toWav = (f) => { const w = path.join(tmp, path.basename(f).replace(AUDIO, "") + ".wav"); execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", f, w]); return w; };

// ---------- how close the words are (only meaningful when both are in the same script) ----------
const words = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
function wordAccuracy(ref, hyp) {
  const r = words(ref), h = words(hyp); if (!r.length) return null;
  if (/[ऀ-ॿ]/.test(ref) !== /[ऀ-ॿ]/.test(hyp)) return null; // Hindi script on one side only
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]); for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return Math.max(0, Math.round((1 - d[r.length][h.length] / r.length) * 100));
}

// ---------- hearing: Whisper, as Vaani uses it ----------
async function whisper(wav, lang, retry = true) {
  try { return await whisperOnce(wav, lang); } catch (e) { if (!retry) throw e; await sleep(1500); return whisper(wav, lang, false); }
}
async function whisperOnce(wav, lang) {
  const form = new FormData(); form.append("file", new Blob([fs.readFileSync(wav)], { type: "audio/wav" }), "said.wav");
  form.append("response_format", "text"); form.append("language", lang); form.append("temperature", "0");
  const r = await fetch("http://127.0.0.1:8178/inference", { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
  return (await r.text()).replace(/\s+/g, " ").trim();
}
const HINGLISH = /\b(mein|me|ka|ki|ke|hai|kya|kaisa|kaisi|kaise|kitna|kitni|pichle|pichhle|batao|dikhao|aur|sirf|kyun|mahine|mahina|saal|hafte|hafta|hua|aya|raha|rahi|kal|bikri|is|iss)\b/gi;

// ---------- answering: the question typed into Vaani, or the recording played into its microphone ----------
const logSince = (t) => fs.readFileSync(LOG, "utf8").split("\n").filter((l) => l.slice(0, 23) >= t);
const nowIso = () => new Date().toISOString().slice(0, 23);
function pathOf(lines) {
  if (lines.some((l) => / ask fast /.test(l) && /"how":"tidied"/.test(l))) return "instant (after tidy-up)";
  if (lines.some((l) => / ask fast /.test(l))) return "instant";
  if (lines.some((l) => / ask done /.test(l) && /"ok":true/.test(l))) return "AI";
  if (lines.some((l) => / ask done /.test(l))) return "failed";
  return "no answer";
}
async function typed(question) {
  const t = nowIso();
  const out = cdp(`(async()=>{ const before=document.querySelector("#board .q")?.textContent; $("typedbox").value=${JSON.stringify(question)}; const t=Date.now(); $("typed").requestSubmit();
    while(document.querySelector("#board .q")?.textContent===before || busy) { await new Promise(r=>setTimeout(r,100)); if(Date.now()-t>120000) return JSON.stringify({timeout:true}); }
    return JSON.stringify({ ms: Date.now()-t, head: document.querySelector("#board .headline")?.textContent || "", say: document.querySelector("#board .say")?.textContent || "" }) })()`);
  const r = JSON.parse(out); return { ...r, path: pathOf(logSince(t)) };
}
async function played(file) {
  // Strictly one recording at a time: open the microphone for one turn, wait until it is listening, play the
  // recording, then wait until the turn has ended and the answer is ready.
  const until = async (js, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cdp(`(${js}) ? "y" : "n"`) === "y") return true; await sleep(200); } return false; };
  await until("!busy && !listening && !talking", 60000);
  cdp('(listen(true), "listening")');
  await until("listening", 8000); await sleep(600);
  const t = nowIso(); execFileSync("afplay", [file]); const stopped = Date.now(), stoppedIso = new Date(stopped).toISOString().slice(0, 23);
  await until("!listening", 15000); await sleep(300); await until("!busy", 90000); await sleep(500);
  const lines = logSince(t), finals = lines.filter((l) => /"type":"final"/.test(l) && !/"text":""/.test(l));
  const heard = finals.map((l) => (l.match(/"text":"((?:[^"\\]|\\.)*)"/) || [])[1] || "").join(" ").trim();
  const answered = lines.find((l) => / (ask fast|ask done) /.test(l) && l.slice(0, 23) >= stoppedIso);
  const ms = answered ? Date.parse(answered.slice(0, 23) + "Z") - stopped : null;
  const screen = JSON.parse(cdp(`JSON.stringify({ head: document.querySelector("#board .headline")?.textContent || "", say: document.querySelector("#board .say")?.textContent || "" })`));
  return { heard, ms, ...screen, path: pathOf(lines) };
}

// ---------- run ----------
console.log(`${recordings.length} recordings in ${folder}${skipped.length ? `; skipped ${skipped.length} WhatsApp-style files (${skipped.join(", ")}): please send them as recorder files` : ""}`);
// Vaani's own voice is off during the test, so it never hears itself: this measures how well it hears people,
// and how soon the answer is ready (with its voice on, speaking starts about half a second later).
cdp(`(speakOn=false, offeredLast=true, endConversation(), "ready")`);
const results = [];
for (const f of recordings) {
  const rel = path.relative(folder, f), want = meant(f), wav = toWav(f);
  let heard, answer;
  if (play) { answer = await played(wav); heard = answer.heard; }
  else {
    heard = await whisper(wav, "en"); if ((heard.match(HINGLISH) || []).filter((w) => !/^(is|me)$/i.test(w)).length >= 2 || /[\u0900-\u097F]/.test(want)) heard = await whisper(wav, "hi");
    answer = await typed(heard || "(nothing heard)");
  }
  const row = { recording: rel, person: rel.includes(path.sep) ? rel.split(path.sep)[0] : path.basename(f).split(/[_\s-]/)[0], meant: want, heard, word_accuracy: want ? wordAccuracy(want, heard) : null,
    path: answer.path, seconds: answer.ms != null ? Math.round(answer.ms / 100) / 10 : null, answer: answer.head, said: answer.say };
  results.push(row);
  console.log(`${rel}: ${row.path}, ${row.seconds ?? "-"} s, heard “${heard}”${row.word_accuracy != null ? ` (${row.word_accuracy}% of words)` : ""}`);
  if (play) cdp('(offeredLast=true, pendingOffer=null, "ok")');
}
if (play) cdp('(endConversation(), "done")');
const out = path.join(root, "eval/results", `real-voices-${new Date().toISOString().slice(0, 10)}${play ? "-played" : ""}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), folder, mode: play ? "played through the speakers" : "heard by Whisper, typed into Vaani", skipped, results }, null, 1));
console.log(`\nSaved ${out}`);
