import AVFoundation
import Testing

@testable import Lumkin

private final class Tests {}

@Suite(.serialized, .timeLimit(.minutes(1))) struct FilesTests {
  @Test func fetchesAFileOnceAndKeepsIt() async throws {
    let server = try await RealLumkin.connected()
    let words = Data("Boots \(UUID().uuidString)".utf8)
    let file = try await RealLumkin.keep(
      words, as: SentFile(mediaType: "text/plain", name: "a/b.txt"))

    let kept = KeptFiles.some()
    let place = try await FileSource.lumkin(server, kept: kept).fetch(file)
    #expect(try Data(contentsOf: place) == words)
    #expect(place.pathExtension == "txt")

    let offline = FileSource.lumkin(.signedOut(at: server.address), kept: kept)
    #expect(try await offline.fetch(file) == place)
    _ = kept.startOver()
    await #expect(throws: LumkinServer.Failure.self) { try await offline.fetch(file) }
  }

  @Test func opensAFileLumkinSent() async throws {
    let server = try await RealLumkin.connected()
    let words = try #require(
      Bundle(for: Tests.self).url(forResource: "page", withExtension: "json"))

    try await following(on: server) { lumkin in
      @MainActor func sent() -> [SentFile] {
        lumkin.threads.main.items.compactMap { item in
          if case .lumkin(let message) = item.kind { message.files } else { nil }
        }.last { !$0.isEmpty } ?? []
      }

      try await RealLumkin.say("Send me the words.")
      try await until("The file shows") { sent().map(\.shownName) == ["page.json"] }
      let place = try await FileSource.lumkin(server, kept: .some()).fetch(sent()[0])
      #expect(try Data(contentsOf: place) == Data(contentsOf: words))
      try await until("The reply follows it") {
        lumkin.threads.main.said.last == "Ready when you are."
      }
      #expect(!sent().isEmpty)
    }
  }

  @Test func opensAFileLumkinWroteAsItIsNow() async throws {
    let server = try await RealLumkin.connected()
    var written: TouchedFile?

    try await RealLumkin.say("Write down the hotel.")
    try await until("The file is written") {
      for event in try await server.read("main", after: 0).events {
        if case .toolFinished(let finished) = event.what, let file = finished.file {
          written = TouchedFile(file, in: event)
        }
      }
      return written != nil
    }
    let file = try #require(written)
    let source = FileSource.lumkin(server, kept: .some())
    let place = try await source.touched(file)

    #expect(file.path == "notes/hotel")
    #expect(place.lastPathComponent == "hotel.txt")
    #expect(try Data(contentsOf: place) == Data("The Prince".utf8))
    try Data("Old".utf8).write(to: place)
    #expect(try await source.touched(file) == place)
    #expect(try Data(contentsOf: place) == Data("The Prince".utf8))

    let gone = TouchedFile(thread: file.thread, event: UUID().uuidString, path: file.path)
    await #expect(throws: LumkinServer.Failure.self) { try await source.touched(gone) }
  }

  @Test func playsWhatTelegramRecordsStraightFromLumkin() async throws {
    let server = try await RealLumkin.connected()
    let sample = try #require(
      Bundle(for: Tests.self).url(forResource: "chime", withExtension: "oga"))
    let file = try await RealLumkin.keep(
      Data(contentsOf: sample), as: SentFile(mediaType: "audio/ogg"))

    let source = FileSource.lumkin(server, kept: .some())
    let asset = try #require(source.asset(file))
    #expect(!asset.url.isFileURL)
    #expect(try await asset.load(.isPlayable))
    #expect(try await asset.load(.duration).seconds > 0.9)

    let audio = AudioPlayer(source: source)
    #expect(audio.length(of: file) == 0)
    await audio.measure(file)
    #expect(audio.length(of: file) > 0.9)
  }

  @Test func keepsNothingThatArrivesAfterSigningOut() async throws {
    let server = try await RealLumkin.connected()
    let kept = KeptFiles.some()
    let source = FileSource.lumkin(server, kept: kept)
    let file = try await RealLumkin.keep(
      Data("Boots \(UUID().uuidString)".utf8), as: SentFile(mediaType: "text/plain"))
    let place = kept.place(for: file, hash: try #require(file.hash))

    let next = kept.startOver()
    await #expect(throws: CancellationError.self) { try await source.fetch(file) }
    #expect(!next.has(place))
  }

  @Test func namesFilesSoTheyOpen() {
    let named = { SentFile(mediaType: "application/pdf", name: $0).nameOnDisk }

    #expect(named("Dr. Tan letter") == "Dr. Tan letter.pdf")
    #expect(named("quote.pdf") == "quote.pdf")
    #expect(named("quote") == "quote.pdf")
    #expect(named("../quote.pdf") == ".._quote.pdf")
  }
}
