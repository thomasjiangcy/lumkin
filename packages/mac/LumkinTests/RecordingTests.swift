import AVFoundation
import AppKit
import SwiftUI
import Testing

@testable import Lumkin

nonisolated private final class QuietRoom: AVAudioRecorder, @unchecked Sendable {
  private var startedAt: Date?
  private var stoppedAt: TimeInterval = 0

  override var isRecording: Bool { startedAt != nil }

  override var currentTime: TimeInterval {
    startedAt.map { Date.now.timeIntervalSince($0) } ?? stoppedAt
  }

  override func record(forDuration duration: TimeInterval) -> Bool {
    startedAt = .now
    return true
  }

  override func updateMeters() {}

  override func averagePower(forChannel channel: Int) -> Float { -20 }

  override func stop() {
    stoppedAt = currentTime
    startedAt = nil
    try? write(stoppedAt)
  }

  private func write(_ length: TimeInterval) throws {
    let file = try AVAudioFile(forWriting: url, settings: settings)
    let frames = AVAudioFrameCount(length * file.processingFormat.sampleRate)
    guard
      let silence = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames)
    else { return }

    silence.frameLength = frames
    try file.write(from: silence)
  }
}

extension Recorder {
  fileprivate static func inAQuietRoom() -> Recorder {
    Recorder(microphone: QuietRoom.init(url:settings:))
  }
}

@Observable private final class Spoken {
  var draft = ""
  let recorder = Recorder.inAQuietRoom()
  var sent: PreparedFile?
}

private struct Box: View {
  @Bindable var spoken: Spoken

  var body: some View {
    let recorder = spoken.recorder

    Dock(
      writing: Writing(
        draft: $spoken.draft, isChecking: !spoken.draft.isBlank, recorder: recorder,
        record: { Task { try? await recorder.start() } }, cancelRecording: recorder.discard,
        playRecording: { Task { await recorder.togglePlaying() } },
        stopRecording: {
          Task {
            _ = try? await recorder.transcribe { _ in SentFile.Transcript(text: "Boots") }
            recorder.discard()
            spoken.draft = "Boots"
          }
        },
        sendRecording: {
          Task {
            _ = try? await recorder.send {
              spoken.sent = $0
              return $0.file
            }
          }
        }), label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct RecordingTests {
  private let spoken = Spoken()

  private func recording() async throws -> NSWindow {
    let window = try shown(VStack { Box(spoken: spoken) })
    try await until("It's ready to type") { window.firstResponder is TypingView }
    try window.press("Record audio")
    try await until("There's a second of it") { spoken.recorder.canSend }
    try await until("It has stopped typing") { !(window.firstResponder is TypingView) }
    return window
  }

  @Test func turnsWhatYouSayIntoWordsToCheck() async throws {
    let window = try await recording()

    #expect(!spoken.recorder.levels.isEmpty)
    try window.press("Stop")
    try await until("The words are in the box") {
      (window.firstResponder as? TypingView)?.string == "Boots"
    }
    #expect(window.button("Discard") != nil)
    try window.press("Discard")
    try await until("The box is empty") { spoken.draft.isEmpty }
  }

  @Test func goesBackToTypingAfterCancelling() async throws {
    let window = try await recording()

    try window.press("Cancel")
    try await until("It's ready to type") { window.firstResponder is TypingView }
    #expect(spoken.recorder.state == .idle)
    #expect(spoken.sent == nil)
  }

  @Test func sendsTheAudio() async throws {
    let window = try await recording()

    try window.press("Send")
    try await until("It's sent") { spoken.sent != nil && spoken.recorder.state == .idle }
    #expect(spoken.sent?.file.recorded == true)
    #expect(spoken.sent?.file.mediaType == "audio/mp4")
  }

  @Test func holdsAndPlaysARecordingWhenTheMacSleeps() async throws {
    let recorder = Recorder.inAQuietRoom()
    try await recorder.start()
    try await until("There's a second of it") { recorder.canSend }

    NSWorkspace.shared.notificationCenter.post(
      name: NSWorkspace.willSleepNotification, object: nil)
    try await until("It's held") { recorder.state == .held }

    let playing = Task { await recorder.togglePlaying() }
    try await until("It plays") { recorder.playedTo ?? 0 > 0 }
    await playing.value
    #expect(recorder.state == .held)
    recorder.discard()
  }
}
