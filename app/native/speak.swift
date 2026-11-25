// Vaani voice helper.
//   vaani-speak --voices            -> prints Indian voices as JSON lines: {id,name,lang,quality,gender}
//   vaani-speak <voice-id> [rate]   -> reads text from stdin and speaks it, then exits
import Foundation
import AVFoundation

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
let rank = [1: "basic", 2: "enhanced", 3: "premium"]

if args.count > 1 && args[1] == "--voices" {
  for v in AVSpeechSynthesisVoice.speechVoices() where v.language.hasSuffix("-IN") {
    let g = v.gender == .male ? "male" : v.gender == .female ? "female" : "unknown"
    let o: [String: Any] = ["id": v.identifier, "name": v.name, "lang": v.language, "quality": rank[v.quality.rawValue] ?? "basic", "gender": g]
    if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) }
  }
  exit(0)
}

final class Speaker: NSObject, AVSpeechSynthesizerDelegate {
  let synth = AVSpeechSynthesizer()
  override init() { super.init(); synth.delegate = self }
  func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { exit(0) }
  func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { exit(0) }
}
let text = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
if text.isEmpty { exit(0) }
let u = AVSpeechUtterance(string: text)
if args.count > 1, let v = AVSpeechSynthesisVoice(identifier: args[1]) { u.voice = v }
let rate = args.count > 2 ? Float(args[2]) ?? 1.0 : 1.0
u.rate = AVSpeechUtteranceDefaultSpeechRate * rate
u.pitchMultiplier = 1.0
u.postUtteranceDelay = 0
let speaker = Speaker()
speaker.synth.speak(u)
signal(SIGTERM) { _ in exit(0) }
RunLoop.main.run()
