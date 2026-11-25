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
execSync(`codesign --force --deep --sign - "${appPath}"`, { stdio: "inherit" });
console.log("built", appPath);
