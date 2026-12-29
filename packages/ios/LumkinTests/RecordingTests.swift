import AVFoundation
import Testing
import UIKit

@testable import Lumkin

extension LiveThread {
  fileprivate func recordForASecond() async throws {
    try await recorder.start()
    #expect(recorder.state == .recording)
    try await until("There's a second of it") { recorder.canSend }
  }

  fileprivate var lastFiles: [SentFile] {
    items.reversed().lazy.compactMap { item in
      if case .you(let message) = item.kind, !message.files.isEmpty { message.files } else { nil }
    }.first ?? []
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct RecordingTests {
  @Test func sendsARecordingLumkinCanHear() async throws {
    let session = try await RealLumkin.session()

    try await following(as: session) { threads in
      let main = threads.main
      try await main.recordForASecond()
      #expect(!main.recorder.levels.isEmpty)
      #expect(UIApplication.shared.isIdleTimerDisabled)

      await main.sendRecording()
      #expect(main.recorder.state == .idle)
      #expect(!UIApplication.shared.isIdleTimerDisabled)
      #expect(main.attachments.shown.isEmpty)
      #expect(main.problem == nil)

      try await until("Lumkin has tried to hear it") { main.lastFiles.first?.transcript != nil }
      let file = try #require(main.lastFiles.first)
      #expect(main.lastFiles.count == 1)
      #expect(file.recorded == true)
      #expect(file.seconds == 1)
      #expect(file.mediaType == "audio/mp4")

      let kept = try await LumkinServer(address: session.address)
        .download(try #require(file.hash), as: session)
      let place = try placeAside(named: "Heard.m4a")
      try FileManager.default.moveItem(at: kept, to: place)
      let length = try await AVURLAsset(url: place).load(.duration).seconds
      #expect((0.9..<2).contains(length))
    }
  }

  @Test func sendsWhatIsAttachedWithIt() async throws {
    try await following(as: RealLumkin.session()) { threads in
      let main = threads.main
      let list = try placeAside(named: "packing.txt")
      try Data("Two jumpers \(UUID().uuidString)".utf8).write(to: list)
      main.attachments.add([PickedFile(file: list)])
      try await main.recordForASecond()
      try await until("The list is uploaded") { main.attachments.canSend }

      await main.sendRecording()
      #expect(main.lastFiles.map(\.mediaType) == ["text/plain", "audio/mp4"])
      #expect(main.attachments.shown.isEmpty)
    }
  }

  @Test func leavesOutWhatIsAttachedAfterLettingGo() async throws {
    try await following(as: RealLumkin.session()) { threads in
      let main = threads.main
      let list = try placeAside(named: "later.txt")
      try Data("Two jumpers \(UUID().uuidString)".utf8).write(to: list)
      try await main.recordForASecond()

      let sending = Task.immediate { await main.sendRecording() }
      #expect(main.recorder.state == .sending)
      main.attachments.add([PickedFile(file: list)])
      await sending.value
      #expect(main.recorder.state == .idle)
      #expect(main.lastFiles.map(\.mediaType) == ["audio/mp4"])
      #expect(main.attachments.shown.count == 1)
      main.attachments.discard()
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
    #expect(!UIApplication.shared.isIdleTimerDisabled)

    let playing = Task { await recorder.togglePlaying() }
    try await until("It plays") { recorder.playedTo ?? 0 > 0 }
    await playing.value
    #expect(!recorder.isPlaying)
    #expect(recorder.state == .held)
    #expect(recorder.length == length)

    recorder.discard()
    #expect(recorder.state == .idle)
    #expect(recorder.levels.isEmpty)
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
    try await following(as: RealLumkin.session()) { threads in
      let message = try #require(threads.main.latest)
      try await threads.main.recordForASecond()
      threads.open(on: message)
      #expect(threads.main.recorder.state == .held)

      let side = try #require(threads.side)
      try await side.recordForASecond()
      threads.close()
      #expect(side.recorder.state == .held)
      threads.open(on: message)
      #expect(threads.side === side)

      side.recorder.discard()
      threads.main.recorder.discard()
    }
  }

  @Test func keepsARecordingThatDidNotSend() async throws {
    let thread = LiveThreads(session: .nowhere, drafts: try .some()).main
    try await thread.recordForASecond()

    await thread.sendRecording()
    #expect(thread.recorder.state == .held)
    #expect(thread.recorder.canSend)
    #expect(thread.problem == "That didn't send. Check your connection, and try again.")
    thread.recorder.discard()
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
    try await following(as: RealLumkin.session()) { threads in
      threads.showsBoth = true
      threads.open(on: try #require(threads.main.latest))
      try await threads.main.recordForASecond()

      threads.showsBoth = false
      #expect(threads.main.recorder.state == .held)
      threads.main.recorder.discard()
    }
  }

  @Test func leavesTypedWordsOutOfARecording() async throws {
    try await following(as: RealLumkin.session()) { threads in
      let main = threads.main
      try await main.recordForASecond()
      main.draft = "Came back while recording"

      await main.sendRecording()
      try await until("It's delivered") { !main.isSending }
      #expect(main.lastFiles.map(\.mediaType) == ["audio/mp4"])
      #expect(main.draft == "Came back while recording")
      #expect(
        !main.items.contains {
          if case .you(let message) = $0.kind { message.text.contains(main.draft) } else { false }
        })
      main.draft = ""
    }
  }

  @Test func forgetsTheProblemWithTheRecording() async throws {
    let thread = LiveThreads(session: .nowhere, drafts: try .some()).main
    try await thread.recordForASecond()
    await thread.sendRecording()
    #expect(thread.problem != nil)

    thread.cancelRecording()
    #expect(thread.problem == nil)
    #expect(thread.recorder.state == .idle)
  }
}
