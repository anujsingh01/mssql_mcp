// Vaani speech helper: listens on the microphone and prints what it hears as JSON lines.
//   {"type":"ready"} {"type":"partial","text":...} {"type":"final","text":...} {"type":"error","message":...}
// Send "stop" on stdin (or close it) to finish; the last words arrive as "final", then it exits.
// "<lang> --auto <pause> <nospeech>": hands-free. A pause of <pause> seconds after speech ends the turn, longer
// when the sentence plainly is not finished ("tell me more about…"); <nospeech> seconds with no words at all
// ends it with an empty "final".
// "--words <file>": names the company uses (one per line), so the recogniser expects them.
// "--record <file.wav>": also keeps what was heard as 16 kHz mono audio, so a second, stronger recogniser
// (Whisper, on this Mac) can hear it again; the "final" line then carries "audio".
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
// "--warm <lang>": loads the speech model for a language without opening the microphone (a moment of silence is
// recognised), so the first real listen starts at once instead of after several seconds. Then exits.
if CommandLine.arguments.count > 2 && CommandLine.arguments[1] == "--warm" {
  guard let r = SFSpeechRecognizer(locale: Locale(identifier: CommandLine.arguments[2])), r.isAvailable else { exit(0) }
  SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else { exit(0) }
    let req = SFSpeechAudioBufferRecognitionRequest()
    if r.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
    let fmt = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
    if let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: 8000) { buf.frameLength = 8000; req.append(buf) }
    req.endAudio()
    _ = r.recognitionTask(with: req) { result, error in
      if error != nil || result?.isFinal == true { emit(["type": "warm"]); exit(0) }
    }
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + 15) { exit(0) }
  RunLoop.main.run()
}
let localeId = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "en-IN"
guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)), recognizer.isAvailable else { fail("This Mac cannot recognise speech in this language yet.") }

let engine = AVAudioEngine()
let request = SFSpeechAudioBufferRecognitionRequest()
request.shouldReportPartialResults = true
if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true } // voice stays on this Mac
var task: SFSpeechRecognitionTask?
var lastText = ""   // everything heard in this turn
var lastPiece = ""  // the recogniser's current piece of text
var committed = ""  // earlier pieces, kept when the recogniser starts a new one after a pause
func firstWord(_ s: String) -> String { String(s.lowercased().split(separator: " ").first ?? "") }
var finished = false
var stopping = false
let args = CommandLine.arguments
let auto = args.count > 2 && args[2] == "--auto"
let pauseSec = auto && args.count > 3 ? Double(args[3]) ?? 1.3 : 1.3
let noSpeechSec = auto && args.count > 4 ? Double(args[4]) ?? 8 : 8
func flag(_ name: String) -> String? { if let i = args.firstIndex(of: name), i + 1 < args.count { return args[i + 1] } ; return nil }
let recordPath = flag("--record")
if let w = flag("--words"), let txt = try? String(contentsOfFile: w, encoding: .utf8) {
  request.contextualStrings = Array(txt.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(100))
}
let recFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
var recFile: AVAudioFile?
var recConverter: AVAudioConverter?
var recFrames: AVAudioFramePosition = 0
var lastChange = Date()
var startedAt = Date()

// A sentence that ends on a word like "about" or "the", or is only a word or two, is not finished yet:
// people pause there to think of a name, so Vaani waits longer before answering.
let unfinished: Set<String> = ["about", "of", "the", "for", "to", "and", "or", "but", "me", "my", "our", "in", "on", "at", "by", "from",
  "with", "more", "is", "are", "was", "what", "how", "which", "why", "who", "when", "where", "a", "an", "some", "also", "show", "tell", "give",
  "compare", "between", "than", "like", "um", "uh", "so", "that", "this", "these", "those", "their", "its", "per", "vs", "versus",
  "का", "की", "के", "में", "और", "से", "को", "पर", "या", "कि", "क्या", "बताओ", "बताइए"]
func pauseFor(_ text: String) -> Double {
  let words = text.lowercased().split(whereSeparator: { $0 == " " || $0 == "," || $0 == "." || $0 == "?" })
  guard let last = words.last else { return pauseSec }
  return words.count <= 2 || unfinished.contains(String(last)) ? pauseSec + 1.5 : pauseSec
}

func finish() {
  if finished { return }
  finished = true
  if !stopping { engine.stop(); engine.inputNode.removeTap(onBus: 0) }
  recFile = nil // closes the file so it is complete before anyone reads it
  var out = ["type": "final", "text": lastText]
  if let p = recordPath, recFrames > 4800, !lastText.isEmpty { out["audio"] = p } // at least 0.3 seconds
  emit(out)
  exit(0)
}

func start() {
  let input = engine.inputNode
  let format = input.outputFormat(forBus: 0)
  if let p = recordPath {
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
    recFile = try? AVAudioFile(forWriting: URL(fileURLWithPath: p), settings: settings, commonFormat: .pcmFormatInt16, interleaved: true)
    recConverter = AVAudioConverter(from: format, to: recFormat)
  }
  input.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in
    request.append(buf)
    guard let c = recConverter, let f = recFile else { return }
    let cap = AVAudioFrameCount(Double(buf.frameLength) * 16000 / format.sampleRate) + 64
    guard let out = AVAudioPCMBuffer(pcmFormat: recFormat, frameCapacity: cap) else { return }
    var fed = false, err: NSError?
    c.convert(to: out, error: &err) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true; status.pointee = .haveData; return buf
    }
    if out.frameLength > 0 { try? f.write(from: out); recFrames += AVAudioFramePosition(out.frameLength) }
  }
  engine.prepare()
  do { try engine.start() } catch { fail("The microphone could not start: \(error.localizedDescription)") }
  task = recognizer.recognitionTask(with: request) { result, error in
    if let r = result {
      let t = r.bestTranscription.formattedString
      let isFinal = r.isFinal
      // Text and the time of the last new word change together, on the main thread, so the pause
      // timer never sees new words with an old time (that cut people off after their first word).
      // When listening stops, the recogniser sometimes sends a last result with no words at all; that must
      // never wipe out what the person said. And after a pause it can start a fresh piece of text ("Tell me
      // more about" … "Moonstone"): the earlier piece is kept and the new one added after it.
      DispatchQueue.main.async {
        if !t.isEmpty {
          let fresh = !lastPiece.isEmpty && Date().timeIntervalSince(lastChange) > 0.8 && t.count < lastPiece.count && firstWord(t) != firstWord(lastPiece)
          if fresh { committed = (committed + " " + lastPiece).trimmingCharacters(in: .whitespaces) }
          lastPiece = t
          let full = (committed + " " + lastPiece).trimmingCharacters(in: .whitespaces)
          if full != lastText { lastText = full; lastChange = Date() }
        }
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
      if !lastText.isEmpty && now.timeIntervalSince(lastChange) > pauseFor(lastText) { stop() }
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
