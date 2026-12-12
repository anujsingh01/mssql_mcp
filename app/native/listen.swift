// Vaani speech helper: listens on the microphone and prints what it hears as JSON lines.
//   {"type":"ready"} {"type":"partial","text":...} {"type":"final","text":...} {"type":"error","message":...}
// Send "stop" on stdin (or close it) to finish; the last words arrive as "final", then it exits.
// "<lang> --auto <pause> <nospeech>": hands-free. A pause of <pause> seconds after speech ends the turn, longer
// when the sentence plainly is not finished ("tell me more about…"); <nospeech> seconds with no words at all
// ends it with an empty "final".
// "--words <file>": names the company uses (one per line), so the recogniser expects them.
// "--record <file.wav>": also keeps what was heard as 16 kHz mono audio, so a second, stronger recogniser
// (Whisper, on this Mac) can hear it again; the "final" line then carries "audio".
// "--duplex": Vaani talks and listens at once. Lines "play <file>\t<text>" on stdin are played through this
// process's own audio engine with Apple's voice processing (echo cancellation) switched on, so the microphone
// hears the person but hardly hears Vaani. Partial words heard while it talks are printed with "talking": "1";
// the app decides whether that is the person cutting in and sends "barge": playback stops and the turn goes on
// like --auto listening. "end" means nothing more will be played ({"type":"done"} once it has finished);
// "hush" stops at once. Each file prints {"type":"played","file":...} when it has been heard.
// "--vad": what is heard also goes out on file descriptor 3 as 16 kHz 16-bit mono, for a speech detector in the app
// (Silero) that answers on stdin with "voice 1" / "voice 0". Once it has answered, its judgement replaces the
// loudness rule: music, a TV or a fan no longer count as a voice, and a soft voice is not missed. "duck 1" / "duck 0"
// lowers and restores Vaani's voice (someone may be starting to talk over it).
import Foundation
import AVFoundation
import Speech
import AudioToolbox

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
let duplex = args.contains("--duplex")
var inTurn = !duplex      // in duplex mode the turn starts only when the person cuts in
var ending = false        // "end": exit once everything queued has been played
var playing = 0           // files scheduled and not yet heard
// Duplex audio goes through Apple's voice-processing unit directly (AVAudioEngine's version will not start with
// an output on Macs whose microphone and speakers are separate devices): 48 kHz mono for both ways.
let vpFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 1, interleaved: false)!
var vpUnit: AudioUnit?
let playLock = NSLock()
var playQ: [Float] = []      // samples still to be played
var playPos = 0
var playMarks: [(end: Int, file: String)] = []
var ring: [Int16] = []    // the last two seconds heard before the person cut in, for Whisper
var spokenNow = ""
if let w = flag("--words"), let txt = try? String(contentsOfFile: w, encoding: .utf8) {
  request.contextualStrings = Array(txt.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(100))
}
let recFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
var recFile: AVAudioFile?
var recConverter: AVAudioConverter?
var recFrames: AVAudioFramePosition = 0
var lastChange = Date()
// The sound of the voice itself: the recogniser shows words late, so the turn never ends while the person is still
// making sound. A slowly adapting noise floor tells voice from the room's hum.
var lastVoice = Date()
var noiseFloor: Float = 0.003
var voicedSeconds: Double = 0 // how much of this turn sounded like a voice, even if no words were recognised
let voiceLock = NSLock()
let vadOn = args.contains("--vad")
var vadSeen = false        // the detector has answered at least once: trust it instead of loudness
var vadSpeech = false
var vadConverter: AVAudioConverter?
let vadOut = FileHandle(fileDescriptor: 3, closeOnDealloc: false)
let vadQueue = DispatchQueue(label: "vad-out")
var playGain: Float = 1.0  // lowered while someone may be talking over Vaani
var startedAt = Date()

// A sentence that ends on a word like "about" or "the", or is only a word or two, is not finished yet:
// people pause there to think of a name, so Vaani waits longer before answering.
let unfinished: Set<String> = ["about", "of", "the", "for", "to", "and", "or", "but", "me", "my", "our", "in", "on", "at", "by", "from",
  "with", "more", "is", "are", "was", "what", "how", "which", "why", "who", "when", "where", "a", "an", "some", "also", "show", "tell", "give",
  "compare", "between", "than", "like", "um", "uh", "so", "that", "this", "these", "those", "their", "its", "per", "vs", "versus",
  "का", "की", "के", "में", "और", "से", "को", "पर", "या", "कि", "क्या", "बताओ", "बताइए",
  // Hindi as the recogniser writes it in English letters ("Jaipur branch mein pichle 6 mahine ka")
  "ka", "ki", "ke", "mein", "main", "me", "aur", "se", "ko", "par", "ya", "kya", "wala", "wali", "wale", "liye", "bhi", "sirf"]
func pauseFor(_ text: String) -> Double {
  let words = text.lowercased().split(whereSeparator: { $0 == " " || $0 == "," || $0 == "." || $0 == "?" })
  guard let last = words.last else { return pauseSec }
  if unfinished.contains(String(last)) { return pauseSec + 3.8 } // mid-sentence: people stop here to think of a name or a period
  return words.count <= 2 ? pauseSec + 1.3 : pauseSec // a word or two ("good morning") is often followed by the question
}

func finish() {
  if finished { return }
  finished = true
  if !stopping { stopAudio() }
  recFile = nil // closes the file so it is complete before anyone reads it
  var out = ["type": "final", "text": lastText]
  // The recording goes along when words were recognised, or when a voice was clearly heard without words (Hindi said
  // while listening in English): Whisper may still make it out. At least 0.3 seconds of recording.
  voiceLock.lock(); let voiced = voicedSeconds; voiceLock.unlock()
  if let p = recordPath, recFrames > 4800, !lastText.isEmpty || voiced >= 0.6 { out["audio"] = p }
  emit(out)
  exit(0)
}

func openRecording() {
  guard let p = recordPath else { return }
  let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
    AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
  recFile = try? AVAudioFile(forWriting: URL(fileURLWithPath: p), settings: settings, commonFormat: .pcmFormatInt16, interleaved: true)
  if let f = recFile, !ring.isEmpty, let b = AVAudioPCMBuffer(pcmFormat: recFormat, frameCapacity: AVAudioFrameCount(ring.count)) {
    b.frameLength = AVAudioFrameCount(ring.count)
    ring.withUnsafeBufferPointer { src in b.int16ChannelData![0].update(from: src.baseAddress!, count: ring.count) }
    try? f.write(from: b); recFrames += AVAudioFramePosition(ring.count)
  }
  ring = []
}

// ---------- duplex: playing Vaani's voice through the echo-cancelled engine ----------
func doneIfIdle() { if duplex && ending && playing == 0 && !inTurn { emit(["type": "done"]); exit(0) } }
func play(_ path: String) {
  guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)),
        let src = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
        (try? file.read(into: src)) != nil,
        let conv = AVAudioConverter(from: file.processingFormat, to: vpFormat),
        let out = AVAudioPCMBuffer(pcmFormat: vpFormat, frameCapacity: AVAudioFrameCount(Double(src.frameLength) * 48000 / file.processingFormat.sampleRate) + 4096)
  else { emit(["type": "played", "file": path, "ok": "0"]); return }
  var fed = false, err: NSError?
  conv.convert(to: out, error: &err) { _, status in
    if fed { status.pointee = .endOfStream; return nil }
    fed = true; status.pointee = .haveData; return src
  }
  let samples = UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength))
  playLock.lock(); playQ.append(contentsOf: samples); playMarks.append((playQ.count, path)); playLock.unlock()
  playing += 1
}
// Streamed speech ("pcm <file>"): raw 16-bit, 24 kHz mono samples that the app writes into the file while the voice
// service is still making them. Playback starts with the first samples; "pcmend <file>" says nothing more is coming.
let streamLock = NSLock()
var streamEnded = Set<String>()
func playStream(_ path: String) {
  playing += 1
  Thread.detachNewThread {
    let fh = FileHandle(forReadingAtPath: path)
    var carry: [UInt8] = [], last: Float = 0, total = 0
    while let fh = fh {
      let chunk = fh.availableData
      if !chunk.isEmpty {
        carry.append(contentsOf: chunk)
        let n = carry.count / 2 * 2
        var out: [Float] = []; out.reserveCapacity(n)
        var i = 0
        while i < n { // 24 kHz to the engine's 48 kHz: each sample, and the point halfway from the one before
          let v = Float(Int16(bitPattern: UInt16(carry[i]) | (UInt16(carry[i + 1]) << 8))) / 32768
          out.append((last + v) / 2); out.append(v); last = v; i += 2
        }
        carry.removeFirst(n)
        playLock.lock(); if !inTurn { playQ.append(contentsOf: out) }; playLock.unlock()
        total += out.count
        continue
      }
      streamLock.lock(); let ended = streamEnded.contains(path); streamLock.unlock()
      if ended && fh.availableData.isEmpty { break }
      usleep(10000)
    }
    playLock.lock(); let queued = !inTurn && total > 0; if queued { playMarks.append((playQ.count, path)) }; playLock.unlock()
    if !queued { DispatchQueue.main.async { playing -= 1; if !inTurn { emit(["type": "played", "file": path, "ok": "0"]) }; doneIfIdle() } }
  }
}
// Called on the audio thread for every block the speakers need: Vaani's voice, or silence.
let renderCB: AURenderCallback = { _, _, _, _, frames, data in
  guard let data = data else { return noErr }
  let out = UnsafeMutableAudioBufferListPointer(data)[0].mData!.assumingMemoryBound(to: Float.self)
  var done: [String] = []
  playLock.lock()
  let n = min(Int(frames), playQ.count - playPos)
  if n > 0 { playQ.withUnsafeBufferPointer { q in out.update(from: q.baseAddress! + playPos, count: n) }; playPos += n
    let g = playGain; if g < 0.999 { for i in 0..<n { out[i] *= g } } }
  if n < Int(frames) { (out + max(n, 0)).update(repeating: 0, count: Int(frames) - max(n, 0)) }
  while let m = playMarks.first, m.end <= playPos { done.append(m.file); playMarks.removeFirst() }
  if playPos >= playQ.count && !playQ.isEmpty { playQ = []; playPos = 0 }
  playLock.unlock()
  if !done.isEmpty { DispatchQueue.main.async { for f in done { playing -= 1; if !inTurn { emit(["type": "played", "file": f]) } }; doneIfIdle() } }
  return noErr
}
// Called on the audio thread when the microphone has a block ready (already echo-cancelled).
let inputCB: AURenderCallback = { _, flags, ts, _, frames, _ in
  guard let unit = vpUnit, let buf = AVAudioPCMBuffer(pcmFormat: vpFormat, frameCapacity: frames) else { return noErr }
  buf.frameLength = frames
  let err = AudioUnitRender(unit, flags, ts, 1, frames, buf.mutableAudioBufferList)
  if err == noErr { heardBuffer(buf, vpFormat) }
  return err
}
func startVoiceProcessing() {
  var desc = AudioComponentDescription(componentType: kAudioUnitType_Output, componentSubType: kAudioUnitSubType_VoiceProcessingIO,
    componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0)
  guard let comp = AudioComponentFindNext(nil, &desc), AudioComponentInstanceNew(comp, &vpUnit) == noErr, let u = vpUnit else { fail("Echo cancellation is not available on this Mac.") }
  var one: UInt32 = 1
  AudioUnitSetProperty(u, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, &one, 4)
  AudioUnitSetProperty(u, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output, 0, &one, 4)
  var asbd = vpFormat.streamDescription.pointee, size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
  AudioUnitSetProperty(u, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &asbd, size)
  AudioUnitSetProperty(u, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, &asbd, size)
  var render = AURenderCallbackStruct(inputProc: renderCB, inputProcRefCon: nil)
  AudioUnitSetProperty(u, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &render, UInt32(MemoryLayout<AURenderCallbackStruct>.size))
  var input = AURenderCallbackStruct(inputProc: inputCB, inputProcRefCon: nil)
  AudioUnitSetProperty(u, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 0, &input, UInt32(MemoryLayout<AURenderCallbackStruct>.size))
  let e1 = AudioUnitInitialize(u); if e1 != noErr { fail("Echo cancellation could not start (\(e1)).") }
  let e2 = AudioOutputUnitStart(u); if e2 != noErr { fail("The microphone could not start with echo cancellation (\(e2)).") }
}
func stopAudio() {
  if let u = vpUnit { AudioOutputUnitStop(u); return }
  engine.stop(); engine.inputNode.removeTap(onBus: 0)
}
func barge() {
  if inTurn { return }
  inTurn = true
  playLock.lock(); playQ = []; playPos = 0; playMarks = []; playLock.unlock(); playing = 0
  openRecording()
  // What was heard so far is mostly Vaani's own voice: the turn starts from the person's words (the app strips
  // the echo), and the pause timer starts now.
  startedAt = Date(); lastChange = Date(); voiceLock.lock(); lastVoice = Date(); voiceLock.unlock()
  emit(["type": "barging"])
}

// Every block heard: to the recogniser, and kept as 16 kHz audio for Whisper (in duplex mode only the last two
// seconds until the person cuts in).
func heardBuffer(_ buf: AVAudioPCMBuffer, _ format: AVAudioFormat) {
  request.append(buf)
  if let ch = buf.floatChannelData, buf.frameLength > 0 {
    var sum: Float = 0; let n = Int(buf.frameLength), x = ch[0]
    for i in 0..<n { sum += x[i] * x[i] }
    let rms = (sum / Float(n)).squareRoot()
    voiceLock.lock()
    if rms < noiseFloor * 2 { noiseFloor = noiseFloor * 0.98 + rms * 0.02 } else { noiseFloor = min(noiseFloor * 1.001, 0.05) }
    if vadSeen { if vadSpeech { lastVoice = Date(); voicedSeconds += Double(buf.frameLength) / buf.format.sampleRate } }
    else if rms > max(noiseFloor * 3.5, 0.006) { lastVoice = Date(); voicedSeconds += Double(buf.frameLength) / buf.format.sampleRate }
    voiceLock.unlock()
  }
  if let vc = vadConverter, let vo = AVAudioPCMBuffer(pcmFormat: recFormat, frameCapacity: AVAudioFrameCount(Double(buf.frameLength) * 16000 / format.sampleRate) + 64) {
    var fedV = false, errV: NSError?
    vc.convert(to: vo, error: &errV) { _, status in
      if fedV { status.pointee = .noDataNow; return nil }
      fedV = true; status.pointee = .haveData; return buf
    }
    if vo.frameLength > 0 {
      let data = Data(bytes: vo.int16ChannelData![0], count: Int(vo.frameLength) * 2)
      vadQueue.async { try? vadOut.write(contentsOf: data) } // never block the audio thread
    }
  }
  guard let c = recConverter, recFile != nil || (duplex && !inTurn) else { return }
  let cap = AVAudioFrameCount(Double(buf.frameLength) * 16000 / format.sampleRate) + 64
  guard let out = AVAudioPCMBuffer(pcmFormat: recFormat, frameCapacity: cap) else { return }
  var fed = false, err: NSError?
  c.convert(to: out, error: &err) { _, status in
    if fed { status.pointee = .noDataNow; return nil }
    fed = true; status.pointee = .haveData; return buf
  }
  guard out.frameLength > 0 else { return }
  if let f = recFile { try? f.write(from: out); recFrames += AVAudioFramePosition(out.frameLength) }
  else {
    let chunk = Array(UnsafeBufferPointer(start: out.int16ChannelData![0], count: Int(out.frameLength)))
    DispatchQueue.main.async {
      if recFile != nil { return }
      ring.append(contentsOf: chunk); if ring.count > 32000 { ring.removeFirst(ring.count - 32000) }
    }
  }
}

func start() {
  if duplex {
    if recordPath != nil { recConverter = AVAudioConverter(from: vpFormat, to: recFormat) }
    if vadOn { vadConverter = AVAudioConverter(from: vpFormat, to: recFormat) }
    startVoiceProcessing()
  } else {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    if recordPath != nil { recConverter = AVAudioConverter(from: format, to: recFormat) }
    if vadOn { vadConverter = AVAudioConverter(from: format, to: recFormat) }
    openRecording()
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in heardBuffer(buf, format) }
    engine.prepare()
    do { try engine.start() } catch { fail("The microphone could not start: \(error.localizedDescription)") }
  }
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
        if isFinal && inTurn { finish() }
        else if isFinal { // the recogniser gave up while Vaani talked: start a fresh one so the person can still cut in
          committed = ""; lastPiece = ""; lastText = ""
        }
        else if inTurn { emit(["type": "partial", "text": lastText]) }
        else { emit(["type": "partial", "text": lastText, "talking": "1"]) }
      }
    }
    if error != nil && !finished && inTurn {
      if lastText.isEmpty && !auto { emit(["type": "error", "message": "I could not hear anything. Check the microphone and try again."]) ; finished = true; exit(1) }
      finish()
    }
  }
  emit(["type": "ready"])
  startedAt = Date(); lastChange = Date()
  if auto {
    // Hands-free: watch for the pause that ends a sentence.
    Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in
      if stopping || finished || !inTurn { return }
      let now = Date()
      voiceLock.lock(); let quietFor = now.timeIntervalSince(lastVoice); voiceLock.unlock()
      if !lastText.isEmpty && now.timeIntervalSince(lastChange) > pauseFor(lastText) && (quietFor > 0.8 || now.timeIntervalSince(lastChange) > pauseFor(lastText) + 1.0) { stop() } // a noisy room never keeps the turn open for long
      else if lastText.isEmpty && now.timeIntervalSince(startedAt) > noSpeechSec { stop() }
    }
  }
}

func stop() {
  if stopping { return }
  stopping = true
  stopAudio(); request.endAudio()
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
  while let line = readLine() {
    let cmd = line.trimmingCharacters(in: .whitespaces)
    if cmd == "stop" { break }
    if cmd == "voice 1" || cmd == "voice 0" { voiceLock.lock(); vadSeen = true; vadSpeech = cmd == "voice 1"; if vadSpeech { lastVoice = Date() }; voiceLock.unlock(); continue }
    if cmd == "duck 1" { playGain = 0.3; continue }
    if cmd == "duck 0" { playGain = 1.0; continue }
    if !duplex { continue }
    if cmd.hasPrefix("play ") {
      let rest = String(cmd.dropFirst(5)), parts = rest.split(separator: "\t", maxSplits: 1).map(String.init)
      DispatchQueue.main.async { if !inTurn { spokenNow = parts.count > 1 ? parts[1] : ""; play(parts[0]) } }
    }
    else if cmd.hasPrefix("pcm ") {
      let rest = String(cmd.dropFirst(4)), parts = rest.split(separator: "\t", maxSplits: 1).map(String.init)
      DispatchQueue.main.async { if !inTurn { spokenNow = parts.count > 1 ? parts[1] : ""; playStream(parts[0]) } }
    }
    else if cmd.hasPrefix("pcmend ") { let path = String(cmd.dropFirst(7)); streamLock.lock(); streamEnded.insert(path); streamLock.unlock() }
    else if cmd == "barge" { DispatchQueue.main.async { barge() } }
    else if cmd == "end" { DispatchQueue.main.async { ending = true; doneIfIdle() } }
    else if cmd == "hush" { DispatchQueue.main.async { if !inTurn { stopAudio(); emit(["type": "done"]); exit(0) } } }
  }
  DispatchQueue.main.async { if duplex && !inTurn { stopAudio(); emit(["type": "done"]); exit(0) }; stop() }
}
RunLoop.main.run()
