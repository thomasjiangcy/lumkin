import CoreImage
import Foundation
import Testing

@testable import Lumkin

enum RealLumkin {
  static func setting(_ name: String) throws -> String {
    try #require(
      ProcessInfo.processInfo.environment[name],
      "These tests need a Lumkin. Run them with pnpm --filter @lumkin/ios check.")
  }

  static func shownCode() async throws -> ConnectLink {
    let card = try #require(URL(string: try setting("CARD_URL")))
    let (picture, _) = try await URLSession.shared.data(from: card)
    let image = try #require(CIImage(data: picture))
    let detector = try #require(CIDetector(ofType: CIDetectorTypeQRCode, context: nil))
    let codes = detector.features(in: image).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    let text = try #require(codes.first)

    return try #require(ConnectLink(text))
  }

  static func connected() async throws -> LumkinServer {
    let link = try await shownCode()
    let server = try await LumkinServer.connect(
      to: link.address, with: link.code, on: ThisDevice.model)

    try await until("Lumkin has said that it's connected") {
      let events = try await server.read("main", after: nil).events
      let connected = events.lastIndex { if case .answered = $0.what { true } else { false } }
      let finished = events.lastIndex { if case .turnFinished = $0.what { true } else { false } }
      return connected ?? .max < finished ?? 0
    }
    return server
  }

  @discardableResult
  static func page(
    _ method: String, _ path: String, _ body: some Encodable = [String: String]()
  ) async throws -> Data {
    try await page(method, path, sending: JSONEncoder().encode(body))
  }

  static func keep(_ data: Data, as file: SentFile) async throws -> SentFile {
    struct Kept: Decodable { let hash: String }

    let answer = try await page("POST", "files", sending: data, as: file.mediaType)
    var file = file
    file.hash = try JSONDecoder().decode(Kept.self, from: answer).hash
    return file
  }

  private static func page(
    _ method: String, _ path: String, sending body: Data, as type: String = "application/json"
  ) async throws -> Data {
    let page = try #require(URL(string: try setting("PAGE_URL")))
    var request = URLRequest(url: page.appending(path: path))
    request.httpMethod = method
    request.httpBody = body
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    let (answer, response) = try await URLSession.shared.data(for: request)
    let status = try #require(response as? HTTPURLResponse).statusCode

    #expect((200..<300).contains(status), "\(method) \(path) answered \(status)")
    return answer
  }

  static func addLetter(to thread: String) async throws {
    let tests = try #require(URL(string: try setting("REDIRECTING_URL")))
    let (_, response) = try await URLSession.shared.data(
      from: tests.appending(path: "letter/\(thread)"))

    #expect((response as? HTTPURLResponse)?.statusCode == 200)
  }

  static func say(_ text: String, in thread: String = "main") async throws {
    struct Said: Encodable {
      struct Part: Encodable {
        let type = "text"
        let text: String
      }

      let content: [Part]
    }

    try await page("POST", "threads/\(thread)/messages", Said(content: [.init(text: text)]))
  }
}

extension LumkinServer {
  static let nowhere = LumkinServer(
    Session(address: ServerAddress("http://localhost:9")!, token: "none"))

  static func signedOut(at address: ServerAddress) -> LumkinServer {
    LumkinServer(Session(address: address, token: "none"))
  }
}

nonisolated extension Keychain {
  static func forTest() -> Keychain { Keychain(service: "test-\(UUID().uuidString)") }
}

extension KeptFiles {
  static func some() -> KeptFiles {
    KeptFiles(directory: .temporaryDirectory.appending(path: "kept-\(UUID().uuidString)"))
  }
}

extension LiveLumkin {
  convenience init(server: LumkinServer, drafts: Drafts) {
    self.init(server: server, drafts: drafts, source: .lumkin(server, kept: .some()))
  }
}

extension LiveThreads {
  convenience init(server: LumkinServer, drafts: Drafts) {
    self.init(server: server, drafts: drafts, source: .lumkin(server, kept: .some()))
  }
}

@MainActor func until(
  _ what: Comment, _ isSo: () async throws -> Bool,
  sourceLocation: SourceLocation = #_sourceLocation
) async throws {
  let end = ContinuousClock.now + .seconds(20)

  while try await !isSo() {
    try #require(ContinuousClock.now < end, what, sourceLocation: sourceLocation)
    try await Task.sleep(for: .milliseconds(20))
  }
}

@MainActor func letsGo<Kept: AnyObject>(
  sourceLocation: SourceLocation = #_sourceLocation, _ make: () async throws -> Kept
) async throws {
  weak var kept: Kept?
  do { kept = try await make() }
  try await until("It's let go", { kept == nil }, sourceLocation: sourceLocation)
}
