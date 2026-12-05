// Who is speaking: four different voices (Mac voices standing in for four people) are learned from one sentence each
// and recognised from a different sentence; an unknown voice is not matched to anyone. Skipped without the model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
process.env.VAANI_COMPANY ||= "ttk-prestige";
process.env.VAANI_VOICEPRINTS = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vaani-vp-")), "voiceprints.json");
const { enroll, identify, forget, list, speakerReady } = await import("../src/speaker.js");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`   FAIL  ${name}${detail ? "  — " + detail : ""}`); } };
if (!speakerReady()) { console.log("0 passed, 0 failed (no voice model on this computer)"); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vaani-spk-"));
const wav = (voice, text, name) => { const a = path.join(dir, name + ".aiff"), w = path.join(dir, name + ".wav"); execFileSync("say", ["-v", voice, "-o", a, text]); execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", a, w]); return w; };
const people = [["Rishi", "hos", "Arjun Mehta"], ["Lekha", "rh-south", "Priya Nair"], ["Daniel", "bm-jaipur", "Vikram Singh"]];
for (const [voice, id, name] of people) enroll({ id, name, file: wav(voice, "Good morning, this is my voice for Vaani. I look after the sales numbers and the dealers in my area.", voice + "-e") });
check("Three people are learned, one sentence each", list().length === 3);
for (const [voice, id, name] of people) {
  const r = identify({ file: wav(voice, "Can someone check why the dealers stopped ordering this month?", voice + "-t") });
  check(`A new sentence in ${name}'s voice is recognised as ${name}`, r.speaker?.id === id, JSON.stringify(r.best));
}
const u = identify({ file: wav("Samantha", "Can someone check why the dealers stopped ordering this month?", "unknown") });
check("A voice nobody taught Vaani is not matched to anyone", u.speaker === null, JSON.stringify(u.best));
const short = identify({ file: wav("Rishi", "Yes.", "short") });
check("A one-word reply is too short to tell, so no name is guessed", short.speaker === null);
{ // two people one after the other in one turn: nobody is named
  const a = wav("Rishi", "Can someone check why the Jaipur dealers stopped ordering this month, and report back by Friday?", "mix-a");
  const b = wav("Lekha", "And mixer grinders are out of stock in Bangalore, that needs fixing this week please.", "mix-b");
  const sherpa = (await import("node:module")).createRequire(import.meta.url)("sherpa-onnx-node");
  const wa = sherpa.readWave(a), wb = sherpa.readWave(b), joined = new Float32Array(wa.samples.length + wb.samples.length);
  joined.set(wa.samples); joined.set(wb.samples, wa.samples.length);
  const mix = path.join(dir, "mix.wav"); sherpa.writeWave(mix, { samples: joined, sampleRate: wa.sampleRate });
  const r = identify({ file: mix });
  check("Two people speaking one after the other in one turn: nobody is named", r.speaker === null, JSON.stringify(r));
}
check("A voiceprint can be deleted", forget({ id: "hos" }).forgotten === true && list().length === 2);
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
