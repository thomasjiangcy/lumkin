import CoreImage
import Foundation
import Testing

@testable import Lumkin

@Suite(.serialized) final class AccountTests {
  private let saved = SavedSession(service: "test-\(UUID().uuidString)")

  deinit {
    try? saved.forget()
  }

  private static func setting(_ name: String) throws -> String {
    try #require(
      ProcessInfo.processInfo.environment[name],
      "These tests need a Lumkin. Run them with pnpm --filter @lumkin/ios check.")
  }

  private static func shownCode() async throws -> ConnectLink {
    let card = try #require(URL(string: try setting("CARD_URL")))
    let (picture, _) = try await URLSession.shared.data(from: card)
    let image = try #require(CIImage(data: picture))
    let detector = try #require(CIDetector(ofType: CIDetectorTypeQRCode, context: nil))
    let codes = detector.features(in: image).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    let text = try #require(codes.first)

    return try #require(ConnectLink(text))
  }

  @Test func staysConnectedWhenOpenedAgain() async throws {
    let account = Account(saved: saved)
    try await account.connect(with: Self.shownCode())
    let session = try #require(account.session)
    let reopened = try #require(Account(saved: saved).session)

    #expect(reopened == session)
    try await LumkinServer(address: reopened.address).check(reopened)
  }

  @Test func signingOutEndsTheSessionOnTheServerToo() async throws {
    let account = Account(saved: saved)
    try await account.connect(with: Self.shownCode())
    let session = try #require(account.session)
    try await account.signOut()

    #expect(account.session == nil)
    #expect(Account(saved: saved).session == nil)
    await #expect {
      try await LumkinServer(address: session.address).check(session)
    } throws: { error in
      guard case LumkinServer.Failure.signedOut = error else { return false }
      return true
    }
  }

  @Test func aCodeConnectsOnlyOneDevice() async throws {
    let link = try await Self.shownCode()
    try await Account(saved: saved).connect(with: link)
    let another = Account(saved: SavedSession(service: "test-\(UUID().uuidString)"))

    await #expect {
      try await another.connect(with: link)
    } throws: { error in
      guard case LumkinServer.Failure.codeRefused = error else { return false }
      return true
    }
    #expect(another.session == nil)
  }

  @Test func isNotSentOnToAnotherServer() async throws {
    let elsewhere = try #require(ServerAddress(try Self.setting("REDIRECTING_URL")))

    await #expect {
      try await LumkinServer(address: elsewhere)
        .check(Session(address: elsewhere, token: "not-for-others"))
    } throws: { error in
      guard case LumkinServer.Failure.unexpected(status: 302) = error else { return false }
      return true
    }
  }
}
