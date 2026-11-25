// Vaani speech helper: listens on the microphone and prints what it hears as JSON lines.
//   {"type":"ready"} {"type":"partial","text":...} {"type":"final","text":...} {"type":"error","message":...}
// Send "stop" on stdin (or close it) to finish; the last words arrive as "final", then it exits.
// "<lang> --auto <pause> <nospeech>": hands-free. A pause of <pause> seconds after speech ends the turn;
// <nospeech> seconds with no words at all ends it with an empty "final".
import Foundation
import AVFoundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)
func emit(_ obj: [String: String]) {
  if let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) { print(s) }
}
func fail(_ m: String) -> Never { emit(["type": "error", "message": m]); exit(1) }

// "--list": print which of Vaani's languages this Mac can recognise, then exit.
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--list" {
  let wanted = ["en-IN", "hi-IN", "ta-IN", "te-IN", "kn-IN", "ml-IN", "mr-IN", "bn-IN", "gu-IN"]
  let have = Set(SFSpeechRecognizer.supportedLocales().map { $0.identifier.replacingOccurrences(of: "_", with: "-") })
  emit(["type": "languages", "list": wanted.filter { have.contains($0) }.joined(separator: ",")])
  exit(0)
}
let localeId = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "en-IN"
guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)), recognizer.isAvailable else { fail("This Mac cannot recognise speech in this language yet.") }

let engine = AVAudioEngine()
let request = SFSpeechAudioBufferRecognitionRequest()
request.shouldReportPartialResults = true
if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true } // voice stays on this Mac
var task: SFSpeechRecognitionTask?
var lastText = ""
var finished = false
var stopping = false
let args = CommandLine.arguments
let auto = args.count > 2 && args[2] == "--auto"
let pauseSec = auto && args.count > 3 ? Double(args[3]) ?? 1.3 : 1.3
let noSpeechSec = auto && args.count > 4 ? Double(args[4]) ?? 8 : 8
var lastChange = Date()
var startedAt = Date()

func finish() {
  if finished { return }
  finished = true
  emit(["type": "final", "text": lastText])
  exit(0)
}

func start() {
  let input = engine.inputNode
  let format = input.outputFormat(forBus: 0)
  input.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in request.append(buf) }
  engine.prepare()
  do { try engine.start() } catch { fail("The microphone could not start: \(error.localizedDescription)") }
  task = recognizer.recognitionTask(with: request) { result, error in
    if let r = result {
      let t = r.bestTranscription.formattedString
      let isFinal = r.isFinal
      // Text and the time of the last new word change together, on the main thread, so the pause
      // timer never sees new words with an old time (that cut people off after their first word).
      DispatchQueue.main.async {
        if t != lastText { lastText = t; lastChange = Date() }
        if isFinal { finish() } else { emit(["type": "partial", "text": lastText]) }
      }
    }
    if error != nil && !finished {
      if lastText.isEmpty && !auto { emit(["type": "error", "message": "I could not hear anything. Check the microphone and try again."]) ; finished = true; exit(1) }
      finish()
    }
  }
  emit(["type": "ready"])
  startedAt = Date(); lastChange = Date()
  if auto {
    // Hands-free: watch for the pause that ends a sentence.
    Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in
      if stopping || finished { return }
      let now = Date()
      if !lastText.isEmpty && now.timeIntervalSince(lastChange) > pauseSec { stop() }
      else if lastText.isEmpty && now.timeIntervalSince(startedAt) > noSpeechSec { stop() }
    }
  }
}

func stop() {
  if stopping { return }
  stopping = true
  engine.stop(); engine.inputNode.removeTap(onBus: 0); request.endAudio()
  DispatchQueue.main.asyncAfter(deadline: .now() + (auto ? 1.0 : 2.5)) { finish() } // safety: never hang
}

SFSpeechRecognizer.requestAuthorization { status in
  guard status == .authorized else { fail("Speech recognition is not allowed. Turn it on in System Settings, Privacy and Security, Speech Recognition, for Vaani.") }
  AVCaptureDevice.requestAccess(for: .audio) { ok in
    guard ok else { fail("The microphone is not allowed. Turn it on in System Settings, Privacy and Security, Microphone, for Vaani.") }
    DispatchQueue.main.async { start() }
  }
}

// Read stdin on a background thread; "stop" or end of input finishes listening.
Thread.detachNewThread {
  while let line = readLine() { if line.trimmingCharacters(in: .whitespaces) == "stop" { break } }
  DispatchQueue.main.async { stop() }
}
RunLoop.main.run()
