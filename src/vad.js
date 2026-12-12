// Is that a human voice? Silero (a small speech-detection model, models/vad/silero_vad.onnx) listens to what the
// microphone hears and says when a person starts and stops speaking. Unlike a loudness rule it ignores music, a TV,
// a fan or a pressure-cooker whistle, and it does not miss a soft voice. Runs on this Mac only; nothing is kept.
// Run as `node src/vad.js`: 16 kHz 16-bit mono audio on stdin → lines "1" (speech started) and "0" (speech ended)
// on stdout, each with the time in milliseconds since the start ("1 1532").
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = process.env.VAANI_VAD_MODEL || path.join(root, "models/vad/silero_vad.onnx");
if (!fs.existsSync(MODEL)) { process.stderr.write("no speech-detection model\n"); process.exit(2); }
const so = require("sherpa-onnx-node");

// minSilenceDuration: a gap this long ends speech (the turn-end rules decide separately when a turn is over).
const vad = new so.Vad({ sileroVad: { model: MODEL, threshold: Number(process.env.VAANI_VAD_THRESHOLD || 0.5), minSilenceDuration: 0.25, minSpeechDuration: 0.12, windowSize: 512 }, sampleRate: 16000, numThreads: 1, debug: 0 }, 20);
const win = new Float32Array(512);
let fill = 0, odd = null, on = false, samples = 0;
process.stdin.on("data", (chunk) => {
  if (odd) { chunk = Buffer.concat([odd, chunk]); odd = null; }
  const n = chunk.length >> 1;
  if (chunk.length & 1) odd = chunk.subarray(chunk.length - 1);
  for (let i = 0; i < n; i++) {
    win[fill++] = chunk.readInt16LE(i * 2) / 32768;
    if (fill === 512) {
      fill = 0; samples += 512;
      vad.acceptWaveform(win);
      const now = vad.isDetected();
      if (now !== on) { on = now; process.stdout.write(`${on ? 1 : 0} ${Math.round(samples / 16)}\n`); }
      while (!vad.isEmpty()) vad.pop(); // segments are not needed, only the moment speech starts and stops
    }
  }
});
process.stdin.on("end", () => process.exit(0));
