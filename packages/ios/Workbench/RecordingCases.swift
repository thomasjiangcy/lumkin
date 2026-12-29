import AVFoundation
import SwiftUI

private func levels(_ count: Int) -> [Double] {
  (0..<count).map { place in
    let at = Double(place)
    let word = max(0, sin(at / 4.2) * 0.7 + sin(at / 1.7) * 0.35 + 0.25)
    return min(1, word * (0.65 + 0.35 * abs(sin(at * 2.3))))
  }
}

private func recorded(_ state: Recorder.State, _ seconds: Int) -> Recorder {
  Recorder(state, levels: levels(seconds * 11), length: TimeInterval(seconds))
}

private let spoken = SentFile(
  hash: "chime-a", mediaType: "audio/mp4", size: 60_000, seconds: 7, recorded: true)
private let transcribed = SentFile(
  hash: "chime-a", mediaType: "audio/mp4", size: 60_000, seconds: 7, recorded: true,
  transcript: SentFile.Transcript(text: "Can you move dinner on Friday to seven?"))

private let listening =
  trip + [you("20", files: [spoken]), ThreadItem(id: "21", kind: .working(nil))]
private let answered =
  trip + [you("20", files: [transcribed]), lumkin("21", "Dinner on Friday is at seven now.")]

private struct Recorded: View {
  var items = trip
  var recorder: Recorder?
  var problem: String?
  var isWorking = false
  var opened: String?

  var body: some View {
    ReadingScreen(
      main: Conversation(items: items, writing: writing(opened == nil ? recorder : nil)),
      side: Conversation(items: family, writing: writing(recorder)),
      opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }

  private func writing(_ recorder: Recorder?) -> Writing {
    Writing(draft: .constant(""), problem: problem, isWorking: isWorking, recorder: recorder)
  }
}

private struct Tried: View {
  @State private var draft = ""
  @State private var problem: String?
  @State private var recorder = Recorder()
  @State private var items = trip

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items, sent: items.count,
        writing: Writing(
          draft: $draft, problem: problem, recorder: recorder,
          record: { Task { await record() } },
          cancelRecording: recorder.discard,
          playRecording: { Task { await recorder.togglePlaying() } },
          sendRecording: { Task { await send() } })),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }

  private func record() async {
    problem = nil
    guard await AVAudioApplication.requestRecordPermission() else {
      problem = String(words: .Words.accountAllowMicrophone)
      return
    }
    do {
      try await recorder.start()
    } catch {
      problem = String(words: .Words.filesNotRecorded)
    }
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
  Case("Recording/ready", Recorded()),
  Case("Recording/started", Recorded(recorder: recorded(.recording, 1))),
  Case("Recording/recording", Recorded(recorder: recorded(.recording, 7))),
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
