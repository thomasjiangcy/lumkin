import AVFoundation
import Testing

@testable import Lumkin

private final class Tests {}

@Suite(.serialized, .timeLimit(.minutes(1))) struct FilesTests {
  @Test func fetchesAFileOnceAndKeepsIt() async throws {
    let session = try await RealLumkin.session()
    let words = Data("Boots \(UUID().uuidString)".utf8)
    let file = try await RealLumkin.keep(
      words, as: SentFile(mediaType: "text/plain", name: "a/b.txt"))

    let kept = KeptFiles.some()
    let place = try await FileSource.lumkin(session, kept: kept).fetch(file)
    #expect(try Data(contentsOf: place) == words)
    #expect(place.pathExtension == "txt")

    let offline = FileSource.lumkin(Session(address: session.address, token: "none"), kept: kept)
    #expect(try await offline.fetch(file) == place)
    _ = kept.startOver()
    await #expect(throws: LumkinServer.Failure.self) { try await offline.fetch(file) }
  }

  @Test func opensAFileLumkinSent() async throws {
    let session = try await RealLumkin.session()
    let words = try #require(
      Bundle(for: Tests.self).url(forResource: "page", withExtension: "json"))

    try await following(as: session) { threads in
      @MainActor func sent() -> [SentFile] {
        threads.main.items.compactMap { item in
          if case .lumkin(let message) = item.kind { message.files } else { nil }
        }.last { !$0.isEmpty } ?? []
      }

      try await RealLumkin.say("Send me the words.")
      try await until("The file shows") { sent().map(\.shownName) == ["page.json"] }
      let place = try await FileSource.lumkin(session, kept: .some()).fetch(sent()[0])
      #expect(try Data(contentsOf: place) == Data(contentsOf: words))
      try await until("The reply follows it") { threads.main.said.last == "Ready when you are." }
      #expect(!sent().isEmpty)
    }
  }

  @Test func playsWhatTelegramRecordsStraightFromLumkin() async throws {
    let session = try await RealLumkin.session()
    let sample = try #require(
      Bundle(for: Tests.self).url(forResource: "chime", withExtension: "oga"))
    let file = try await RealLumkin.keep(
      Data(contentsOf: sample), as: SentFile(mediaType: "audio/ogg"))

    let source = FileSource.lumkin(session, kept: .some())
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
    let session = try await RealLumkin.session()
    let kept = KeptFiles.some()
    let source = FileSource.lumkin(session, kept: kept)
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
