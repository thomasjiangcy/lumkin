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

  static func session() async throws -> Session {
    let link = try await shownCode()
    return try await LumkinServer(address: link.address).openSession(with: link.code, on: "iPhone")
  }

  @discardableResult
  static func page(
    _ method: String, _ path: String, _ body: some Encodable = [String: String]()
  ) async throws -> Data {
    let page = try #require(URL(string: try setting("PAGE_URL")))
    var request = URLRequest(url: page.appending(path: path))
    request.httpMethod = method
    request.httpBody = try JSONEncoder().encode(body)
    let (answer, response) = try await URLSession.shared.data(for: request)
    let status = try #require(response as? HTTPURLResponse).statusCode

    #expect((200..<300).contains(status), "\(method) \(path) answered \(status)")
    return answer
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

@MainActor func until(
  _ what: Comment, _ isSo: () throws -> Bool, sourceLocation: SourceLocation = #_sourceLocation
) async throws {
  let end = ContinuousClock.now + .seconds(20)

  while try !isSo() {
    try #require(ContinuousClock.now < end, what, sourceLocation: sourceLocation)
    try await Task.sleep(for: .milliseconds(20))
  }
}
