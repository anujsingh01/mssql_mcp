// Builds Vaani.app with its icon, the voice helper and the macOS permission texts, then signs it for this Mac.
import { packager } from "@electron/packager";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [out] = await packager({
  dir: appDir, out: path.join(appDir, "dist"), overwrite: true, name: "Vaani", platform: "darwin", arch: process.arch,
  icon: path.join(appDir, "build/vaani.icns"), appBundleId: "com.ttkprestige.vaani", appCategoryType: "public.app-category.business",
  extraResource: [path.join(appDir, "native/vaani-listen"), path.join(appDir, "native/vaani-speak")],
  ignore: [/^\/dist/, /^\/native\//, /^\/build\/(make-icon|configure|package)/],
  extendInfo: {
    NSMicrophoneUsageDescription: "Vaani listens when you hold Space or tap the microphone, so you can ask questions out loud.",
    NSSpeechRecognitionUsageDescription: "Vaani turns your spoken question into text on this Mac.",
  },
});
const appPath = path.join(out, "Vaani.app");
// Sign with this Mac's own Apple certificate when there is one, so every new build is the same app to macOS:
// the Keychain ("Always Allow") and microphone permissions carry over instead of being asked again after each
// update (which also froze Vaani until someone clicked Allow). Without a certificate, an ad-hoc signature.
let identity = "-";
try {
  const ids = execSync("security find-identity -v -p codesigning", { encoding: "utf8" });
  identity = (ids.match(/\)\s+([0-9A-F]{40})\s+"(?:Developer ID Application|Apple Development)[^"]*"/) || [])[1] || "-";
} catch {}
execSync(`codesign --force --deep --sign ${identity} "${appPath}"`, { stdio: "inherit" });
console.log("signed with", identity === "-" ? "an ad-hoc signature" : "this Mac's Apple certificate");
console.log("built", appPath);
