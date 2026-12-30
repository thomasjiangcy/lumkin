import AVFoundation
import Testing
import UIKit

@testable import Lumkin

extension LiveThread {
  fileprivate func recordForASecond() async throws {
    let recorder = composer.recorder
    try await recorder.start()
    #expect(recorder.state == .recording)
    try await until("There's a second of it") { recorder.canSend }
  }

  fileprivate static func hearing(
    _ transcribe: @escaping @MainActor (PreparedFile) async throws -> SentFile.Transcript
  ) throws -> LiveThread {
    let real = FileSource.lumkin(.nowhere, kept: .some())

    return LiveThread(
      main: .nowhere, drafts: try .some(),
      source: FileSource(
        fetch: real.fetch, touched: real.touched, asset: real.asset, upload: real.upload,
        transcribe: transcribe))
  }

  fileprivate var lastFiles: [SentFile] {
    items.reversed().lazy.compactMap { item in
      if case .you(let message) = item.kind, !message.files.isEmpty { message.files } else { nil }
    }.first ?? []
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct RecordingTests {
  @Test func sendsARecordingLumkinCanHear() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      let main = lumkin.threads.main
      try await main.recordForASecond()
      #expect(!main.composer.recorder.levels.isEmpty)
      #expect(UIApplication.shared.isIdleTimerDisabled)

      await main.composer.sendRecording()
      #expect(main.composer.recorder.state == .idle)
      #expect(!UIApplication.shared.isIdleTimerDisabled)
      #expect(main.composer.attachments.shown.isEmpty)
      #expect(main.problem == nil)

      try await until("Lumkin has tried to hear it") { main.lastFiles.first?.transcript != nil }
      let file = try #require(main.lastFiles.first)
      #expect(main.lastFiles.count == 1)
      #expect(file.recorded == true)
      #expect(file.seconds == 1)
      #expect(file.mediaType == "audio/mp4")

      let kept = try await server.download(try #require(file.hash))
      let place = try placeAside(named: "Heard.m4a")
      try FileManager.default.moveItem(at: kept, to: place)
      let length = try await AVURLAsset(url: place).load(.duration).seconds
      #expect((0.9..<2).contains(length))
    }
  }

  @Test func sendsWhatIsAttachedWithIt() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main
      let list = try placeAside(named: "packing.txt")
      try Data("Two jumpers \(UUID().uuidString)".utf8).write(to: list)
      main.composer.attachments.add([PickedFile(file: list)])
      try await main.recordForASecond()
      try await until("The list is uploaded") { main.composer.attachments.canSend }

      await main.composer.sendRecording()
      #expect(main.lastFiles.map(\.mediaType) == ["text/plain", "audio/mp4"])
      #expect(main.composer.attachments.shown.isEmpty)
    }
  }

  @Test func putsTheWordsInTheBoxToCheck() async throws {
    let thread = try LiveThread.hearing { _ in SentFile.Transcript(text: " Dinner at seven ") }
    try await thread.recordForASecond()

    await thread.composer.stopRecording()
    #expect(thread.composer.recorder.state == .idle)
    #expect(thread.composer.draft == "Dinner at seven")
    #expect(thread.composer.isChecking)
    #expect(thread.composer.attachments.shown.isEmpty)

    thread.composer.draft = "Dinner at eight"
    #expect(thread.composer.isChecking)
    thread.composer.draft = ""
    #expect(!thread.composer.isChecking)
  }

  @Test(arguments: [
    (SentFile.Transcript(text: " "), "No words in this"),
    (
      SentFile.Transcript(missing: "unavailable"),
      "That couldn't be written down. You can still send it."
    ),
  ])
  func keepsARecordingWithoutWords(_ heard: SentFile.Transcript, _ problem: String) async throws {
    let thread = try LiveThread.hearing { _ in heard }
    try await thread.recordForASecond()

    await thread.composer.stopRecording()
    #expect(thread.composer.recorder.state == .held)
    #expect(thread.problem == problem)
    #expect(thread.composer.draft.isEmpty)
    #expect(!thread.composer.isChecking)
    thread.composer.recorder.discard()
  }

  @Test func forgetsTheWordsOfWhatWasCancelledOrSentMeanwhile() async throws {
    let recorder = Recorder()
    for next in [Recorder.State.idle, .sending] {
      try await recorder.start()
      try await until("There's a second of it") { recorder.canSend }

      let heard = try await recorder.transcribe { prepared in
        #expect(recorder.state == .transcribing)
        if next == .idle {
          recorder.discard()
        } else {
          _ = try await recorder.send { sent in
            #expect(sent.place == prepared.place)
            return sent.file
          }
        }
        return SentFile.Transcript(text: "Dinner at seven")
      }
      #expect(heard == nil)
      #expect(recorder.state == .idle)
    }
  }

  @Test func keepsTheAddButtonWhenAMessageComesBackToTheWords() async throws {
    let thread = try LiveThread.hearing { _ in
      try await Task.sleep(for: .milliseconds(200))
      return SentFile.Transcript(text: "Dinner at seven")
    }
    try await thread.recordForASecond()

    let stopping = Task { await thread.composer.stopRecording() }
    try await until("It's being written down") { thread.composer.recorder.state == .transcribing }
    thread.composer.draft = "Book a table"
    thread.composer.send()
    await stopping.value
    #expect(thread.composer.draft == "Dinner at seven")
    #expect(thread.composer.isChecking)

    try await until("It gives up on sending") { !thread.isSending }
    #expect(thread.composer.draft == "Book a table\n\nDinner at seven")
    #expect(!thread.composer.isChecking)
  }

  @Test func asksLumkinForTheWords() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main
      try await main.recordForASecond()

      await main.composer.stopRecording()
      #expect(main.composer.recorder.state == .held)
      #expect(main.problem == "That couldn't be written down. You can still send it.")
      await main.composer.sendRecording()
      #expect(main.lastFiles.map(\.mediaType) == ["audio/mp4"])
    }
  }

  @Test func leavesOutWhatIsAttachedAfterLettingGo() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main
      let list = try placeAside(named: "later.txt")
      try Data("Two jumpers \(UUID().uuidString)".utf8).write(to: list)
      try await main.recordForASecond()

      let sending = Task.immediate { await main.composer.sendRecording() }
      #expect(main.composer.recorder.state == .sending)
      main.composer.attachments.add([PickedFile(file: list)])
      await sending.value
      #expect(main.composer.recorder.state == .idle)
      #expect(main.lastFiles.map(\.mediaType) == ["audio/mp4"])
      #expect(main.composer.attachments.shown.count == 1)
      main.composer.attachments.discard()
    }
  }

  @Test(arguments: [
    (AVAudioSession.interruptionNotification, AVAudioSession.InterruptionType.began),
    (UIApplication.didEnterBackgroundNotification, nil),
  ])
  func holdsARecordingWhenSomethingCutsIn(
    _ what: Notification.Name, _ kind: AVAudioSession.InterruptionType?
  ) async throws {
    let recorder = Recorder()
    try await recorder.start()
    try await until("There's a second of it") { recorder.canSend }

    NotificationCenter.default.post(
      name: what, object: nil,
      userInfo: kind.map { [AVAudioSessionInterruptionTypeKey: $0.rawValue] })
    try await until("It's held") { recorder.state == .held }
    let length = recorder.length
    #expect(abs(recorder.heard(at: .now) - length) < 0.3)
    #expect(!UIApplication.shared.isIdleTimerDisabled)

    let playing = Task { await recorder.togglePlaying() }
    try await until("It plays") { recorder.playedTo ?? 0 > 0 }
    await playing.value
    #expect(!recorder.isPlaying)
    #expect(recorder.state == .held)
    #expect(recorder.length == length)

    recorder.discard()
    #expect(recorder.state == .idle)

    try await recorder.start()
    #expect(recorder.length < length)
    recorder.discard()
  }

  @Test func forgetsARecordingTooShortToHear() async throws {
    let recorder = Recorder()
    try await recorder.start()
    recorder.hold()
    #expect(recorder.state == .idle)

    #expect(AVAudioSession.sharedInstance().category == .playback)
  }

  @Test func recordsAgainRightAfterCancelling() async throws {
    let recorder = Recorder()
    let cancelled = Task { try await recorder.start() }
    try await until("It has begun") { recorder.state == .recording }
    recorder.discard()
    #expect(!UIApplication.shared.isIdleTimerDisabled)

    try await recorder.start()
    try await cancelled.value
    try await until("There's a second of it") { recorder.canSend }
    #expect(recorder.state == .recording)
    recorder.discard()
  }

  @Test func holdsARecordingWhenAnotherThreadOpens() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let message = try #require(lumkin.threads.main.latest)
      try await lumkin.threads.main.recordForASecond()
      lumkin.threads.open(on: message)
      #expect(lumkin.threads.main.composer.recorder.state == .held)

      let side = try #require(lumkin.threads.side)
      try await side.recordForASecond()
      lumkin.threads.close()
      #expect(side.composer.recorder.state == .held)
      lumkin.threads.open(on: message)
      #expect(lumkin.threads.side === side)

      side.composer.recorder.discard()
      lumkin.threads.main.composer.recorder.discard()
    }
  }

  @Test func keepsARecordingThatDidNotSend() async throws {
    let thread = LiveThreads(server: .nowhere, drafts: try .some()).main
    try await thread.recordForASecond()

    await thread.composer.sendRecording()
    #expect(thread.composer.recorder.state == .held)
    #expect(thread.composer.recorder.canSend)
    #expect(thread.problem == "That didn't send. Check your connection, and try again.")
    thread.composer.recorder.discard()
  }

  @Test func doesNotSendWhatWasCancelledOnItsWay() async throws {
    let recorder = Recorder()
    try await recorder.start()
    try await until("There's a second of it") { recorder.canSend }

    let sent = try await recorder.send { prepared in
      #expect(recorder.state == .sending)
      #expect(!recorder.canSend)
      recorder.discard()
      return prepared.file
    }
    #expect(sent == nil)
    #expect(recorder.state == .idle)
  }

  @Test func playsOnFromWhereItWasPaused() async throws {
    let recorder = Recorder()
    try await recorder.start()
    try await until("There's a second of it") { recorder.canSend }
    recorder.hold()

    let playing = Task { await recorder.togglePlaying() }
    try await until("It plays") { recorder.playedTo ?? 0 > 0.2 }
    await recorder.togglePlaying()
    await playing.value
    let paused = try #require(recorder.playedTo)
    #expect(!recorder.isPlaying)
    #expect(paused > 0.2)

    let playingOn = Task { await recorder.togglePlaying() }
    try await until("It plays on") { recorder.playedTo ?? 0 > paused }
    await playingOn.value
    #expect(recorder.playedTo == nil)
    recorder.discard()
  }

  @Test func recordsOneThingAtATime() async throws {
    let (first, second) = (Recorder(), Recorder())
    try await first.start()
    try await until("There's a second of it") { first.canSend }

    try await second.start()
    #expect(first.state == .held)
    #expect(second.state == .recording)
    try await until("There's a second of it") { second.canSend }
    #expect(second.state == .recording)
    #expect(UIApplication.shared.isIdleTimerDisabled)
    first.discard()
    second.discard()
  }

  @Test func holdsARecordingAThreadHasCovered() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      lumkin.threads.showsBoth = true
      lumkin.threads.open(on: try #require(lumkin.threads.main.latest))
      try await lumkin.threads.main.recordForASecond()

      lumkin.threads.showsBoth = false
      #expect(lumkin.threads.main.composer.recorder.state == .held)
      lumkin.threads.main.composer.recorder.discard()
    }
  }

  @Test func leavesTypedWordsOutOfARecording() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      let main = lumkin.threads.main
      try await main.recordForASecond()
      main.composer.draft = "Came back while recording"

      await main.composer.sendRecording()
      try await until("It's delivered") { !main.isSending }
      #expect(main.lastFiles.map(\.mediaType) == ["audio/mp4"])
      #expect(main.composer.draft == "Came back while recording")
      #expect(
        !main.items.contains {
          if case .you(let message) = $0.kind {
            message.text.contains(main.composer.draft)
          } else {
            false
          }
        })
      main.composer.draft = ""
    }
  }

  @Test func forgetsTheProblemWithTheRecording() async throws {
    let thread = LiveThreads(server: .nowhere, drafts: try .some()).main
    try await thread.recordForASecond()
    await thread.composer.sendRecording()
    #expect(thread.problem != nil)

    thread.composer.cancelRecording()
    #expect(thread.problem == nil)
    #expect(thread.composer.recorder.state == .idle)
  }
}
