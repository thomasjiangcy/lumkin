import AVFoundation
import SwiftUI

private func levels(_ count: Int) -> [Double] {
  (0..<count).map { place in
    let at = Double(place) * 11 * Recorder.beat
    let word = max(0, sin(at / 4.2) * 0.7 + sin(at / 1.7) * 0.35 + 0.25)
    return min(1, word * (0.65 + 0.35 * abs(sin(at * 2.3))))
  }
}

private func recorded(_ state: Recorder.State, _ seconds: Int) -> Recorder {
  Recorder(
    state, levels: levels(Int(Double(seconds) / Recorder.beat)), length: TimeInterval(seconds))
}

private let spoken = SentFile(
  hash: "chime-a", mediaType: "audio/mp4", size: 60_000, seconds: 7, recorded: true)
private let transcribed = SentFile(
  hash: "chime-a", mediaType: "audio/mp4", size: 60_000, seconds: 7, recorded: true,
  transcript: SentFile.Transcript(text: "Can you move dinner on Friday to seven?"))

private let said =
  "Move the dentist to Thursday afternoon, and tell me if it clashes with anything."

private let listening =
  trip + [you("20", files: [spoken]), ThreadItem(id: "21", kind: .working(nil))]
private let answered =
  trip + [you("20", files: [transcribed]), lumkin("21", "Dinner on Friday is at seven now.")]

private struct Recorded: View {
  var items = trip
  var recorder: Recorder?
  var talking = Talking()
  var problem: String?
  var isWorking = false
  var words = ""
  var opened: String?

  var body: some View {
    ReadingScreen(
      main: Conversation(items: items, writing: opened == nil ? used : writing()),
      side: Conversation(items: family, writing: used),
      opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }

  private var used: Writing { writing(recorder, talking) }

  private func writing(_ recorder: Recorder? = nil, _ talking: Talking = Talking()) -> Writing {
    Writing(
      draft: .constant(words), problem: problem, isWorking: isWorking, isChecking: !words.isEmpty,
      recorder: recorder, talking: talking)
  }
}

private struct Tried: View {
  var isSilent = false

  @State private var draft = ""
  @State private var isChecking = false
  @State private var problem: String?
  @State private var recorder = Recorder()
  @State private var talking = Talking()
  @State private var items = trip

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items, sent: items.count,
        writing: Writing(
          draft: $draft, problem: problem, isChecking: isChecking && !draft.isBlank, send: say,
          recorder: recorder, talking: talking,
          record: { Task { await record() } },
          cancelRecording: recorder.discard,
          playRecording: { Task { await recorder.togglePlaying() } },
          stopRecording: { Task { await stop() } },
          sendRecording: { Task { await send() } })),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }

  private func record() async {
    problem = nil
    guard await isAllowed() else {
      problem = String(words: .Words.accountAllowMicrophone)
      return
    }
    do {
      try await recorder.start()
    } catch {
      problem = String(words: .Words.filesNotRecorded)
    }
  }

  private func isAllowed() async -> Bool {
    if isSilent { true } else { await AVAudioApplication.requestRecordPermission() }
  }

  private func stop() async {
    let heard = try? await recorder.transcribe { _ in
      try await Task.sleep(for: .seconds(1.5))
      return SentFile.Transcript(text: said)
    }
    guard let words = heard?.text else { return }

    recorder.discard()
    draft = words
    isChecking = true
  }

  private func say() {
    items = trip + [you("22", draft)]
    draft = ""
  }

  private func send() async {
    recorder.discard()
    items = listening
    try? await Task.sleep(for: .seconds(2))
    items = answered
  }
}

let recording = [
  Case("Recording/try-it", Tried()),
  Case("Recording/try-it-silent", Tried(isSilent: true)),
  Case("Recording/ready", Recorded()),
  Case("Recording/ready-while-working", Recorded(items: listening, isWorking: true)),
  Case(
    "Recording/pressed", Recorded(recorder: recorded(.recording, 0), talking: Talking(.pressed))),
  Case(
    "Recording/hold-started",
    Recorded(recorder: recorded(.recording, 0), talking: Talking(.holding))),
  Case(
    "Recording/holding", Recorded(recorder: recorded(.recording, 7), talking: Talking(.holding))),
  Case(
    "Recording/sliding-left",
    Recorded(recorder: recorded(.recording, 7), talking: Talking(.holding, left: 88))),
  Case(
    "Recording/sliding-up",
    Recorded(recorder: recorded(.recording, 7), talking: Talking(.holding, up: 60))),
  Case("Recording/let-go", Recorded(recorder: recorded(.sending, 7), talking: Talking(.letGo))),
  Case(
    "Recording/holding-in-thread",
    Recorded(recorder: recorded(.recording, 7), talking: Talking(.holding), opened: "3")),
  Case("Recording/started", Recorded(recorder: recorded(.recording, 1))),
  Case("Recording/recording", Recorded(recorder: recorded(.recording, 7))),
  Case("Recording/transcribing", Recorded(recorder: recorded(.transcribing, 7))),
  Case("Recording/checking", Recorded(words: said)),
  Case("Recording/checking-in-thread", Recorded(words: said, opened: "3")),
  Case(
    "Recording/not-transcribed",
    Recorded(recorder: recorded(.held, 7), problem: String(words: .Words.filesNotTranscribed))),
  Case("Recording/held", Recorded(recorder: recorded(.held, 12))),
  Case("Recording/sending", Recorded(recorder: recorded(.sending, 7))),
  Case("Recording/sent", Recorded(items: listening, isWorking: true)),
  Case("Recording/answered", Recorded(items: answered)),
  Case(
    "Recording/not-allowed", Recorded(problem: String(words: .Words.accountAllowMicrophone))),
  Case(
    "Recording/did-not-send",
    Recorded(recorder: recorded(.held, 7), problem: String(words: .Words.threadNotSent))),
  Case("Recording/thread", Recorded(recorder: recorded(.recording, 7), opened: "3")),
]
