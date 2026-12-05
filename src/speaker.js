// Who is speaking: a small voice-recognition model on this Mac (sherpa-onnx with models/speaker/…onnx) turns a few
// seconds of speech into a voiceprint (256 numbers, not a recording). Voiceprints are kept per person on this computer
// (data/companies/<id>/voiceprints.json) and can be deleted; nothing leaves the Mac.
// Run as `node src/speaker.js --serve`: JSON requests per line → JSON answers.
//   { cmd: "enroll", id, name, file }  adds this recording to the person's voiceprint
//   { cmd: "identify", file }          → { speaker: { id, name, score } | null, best }
//   { cmd: "list" } / { cmd: "forget", id }
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import pack from "./company.cjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = process.env.VAANI_SPEAKER_MODEL || path.join(root, "models/speaker/wespeaker_en_voxceleb_resnet34_LM.onnx");
const FILE = () => process.env.VAANI_VOICEPRINTS || pack.data("voiceprints.json");
// Same voice scores about 0.9, different voices at most about 0.8 in tests: a match needs 0.84 and a clear lead.
const MATCH = Number(process.env.VAANI_SPEAKER_MATCH || 0.84), LEAD = 0.06;

let ex = null;
function extractor() {
  if (!ex) { const sherpa = require("sherpa-onnx-node"); ex = { sherpa, x: new sherpa.SpeakerEmbeddingExtractor({ model: MODEL, numThreads: 2, debug: false }) }; }
  return ex;
}
export const speakerReady = () => fs.existsSync(MODEL);
function embedSamples(samples, sampleRate) {
  if (!samples?.length || samples.length < sampleRate * 0.8) return null; // under 0.8 s is too little to tell
  const { x } = extractor(); const s = x.createStream(); s.acceptWaveform({ samples, sampleRate }); return Array.from(x.compute(s));
}
function embed(file) { const w = extractor().sherpa.readWave(file); return embedSamples(w.samples, w.sampleRate); }
const cos = (a, b) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return d / Math.sqrt(na * nb); };
const read = () => { try { return JSON.parse(fs.readFileSync(FILE(), "utf8")); } catch { return { people: {} }; } };
const write = (v) => { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); fs.writeFileSync(FILE(), JSON.stringify(v)); };
const mean = (list) => list[0].map((_, i) => list.reduce((t, v) => t + v[i], 0) / list.length);

export function enroll({ id, name, file }) {
  const e = embed(file); if (!e) return { ok: false, error: "That was too short to learn a voice. Say a full sentence." };
  const v = read(); const p = v.people[id] || { name, samples: [] };
  // A later sentence must sound like the first: never mix two people into one voiceprint.
  if (p.samples.length && cos(e, p.print) < 0.7) return { ok: false, error: `That sounded like a different voice from ${p.name}'s. Please let ${p.name.split(" ")[0]} say it.` };
  p.name = name || p.name; p.samples = [...p.samples, e].slice(-6); p.print = mean(p.samples); p.updated = new Date().toISOString();
  v.people[id] = p; write(v);
  return { ok: true, id, name: p.name, samples: p.samples.length };
}
function whoIs(e, people) {
  const scored = people.map(([id, p]) => ({ id, name: p.name, score: Math.round(cos(e, p.print) * 1000) / 1000 })).sort((a, b) => b.score - a.score);
  const [a, b] = scored; return { speaker: a.score >= MATCH && (!b || a.score - b.score >= LEAD) ? a : null, best: scored.slice(0, 3) };
}
export function identify({ file }) {
  const v = read(), people = Object.entries(v.people); if (!people.length) return { speaker: null, reason: "no voiceprints yet" };
  const w = extractor().sherpa.readWave(file), e = embedSamples(w.samples, w.sampleRate); if (!e) return { speaker: null, reason: "too short" };
  const whole = whoIs(e, people);
  // A long turn may hold two people talking one after the other: if its first and second halves sound like different
  // people, nobody is named, rather than giving one person the other's words.
  if (w.samples.length >= w.sampleRate * 5) {
    const half = Math.floor(w.samples.length / 2);
    const h1 = embedSamples(w.samples.slice(0, half), w.sampleRate), h2 = embedSamples(w.samples.slice(half), w.sampleRate);
    if (h1 && h2) {
      const a = whoIs(h1, people), b = whoIs(h2, people);
      if (cos(h1, h2) < 0.6 || (a.speaker && b.speaker && a.speaker.id !== b.speaker.id) || (whole.speaker && (a.best[0].id !== b.best[0].id)))
        return { speaker: null, reason: "two voices", halves: [a.best[0], b.best[0]], best: whole.best };
    }
  }
  return whole;
}
export const list = () => Object.entries(read().people).map(([id, p]) => ({ id, name: p.name, samples: p.samples.length, updated: p.updated }));
export function forget({ id }) { const v = read(); const had = !!v.people[id]; delete v.people[id]; write(v); return { forgotten: had }; }

if (process.argv.includes("--serve")) {
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    let r; try { r = JSON.parse(line); } catch { return; }
    let out; try { out = { enroll, identify, list: () => ({ people: list() }), forget, warm: () => (speakerReady() ? (extractor(), { warm: true }) : { warm: false }) }[r.cmd]?.(r) ?? { error: "unknown command" }; } catch (e) { out = { error: String(e.message || e) }; }
    process.stdout.write(JSON.stringify({ ...out, rid: r.rid }) + "\n"); // rid: the request's number (id is a person)
  });
}
