import Foundation
import Testing

@testable import Lumkin

@Suite(.serialized) final class AccountTests {
  private let saved = SavedSession(service: "test-\(UUID().uuidString)")

  deinit {
    try? saved.forget()
  }

  @Test func staysConnectedWhenOpenedAgain() async throws {
    let account = Account(saved: saved)
    try await account.connect(with: RealLumkin.shownCode())
    let session = try #require(account.session)
    let reopened = try #require(Account(saved: saved).session)

    #expect(reopened == session)
    _ = try await LumkinServer(address: reopened.address).read("main", after: nil, as: reopened)
  }

  @Test func signingOutEndsTheSessionOnTheServerToo() async throws {
    let account = Account(saved: saved)
    try await account.connect(with: RealLumkin.shownCode())
    let session = try #require(account.session)
    try await account.signOut()

    #expect(account.session == nil)
    #expect(Account(saved: saved).session == nil)
    await #expect {
      _ = try await LumkinServer(address: session.address).read("main", after: nil, as: session)
    } throws: { error in
      guard case LumkinServer.Failure.signedOut = error else { return false }
      return true
    }
  }

  @Test func aCodeConnectsOnlyOneDevice() async throws {
    let link = try await RealLumkin.shownCode()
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
    let elsewhere = try #require(ServerAddress(try RealLumkin.setting("REDIRECTING_URL")))

    await #expect {
      _ = try await LumkinServer(address: elsewhere)
        .read("main", after: nil, as: Session(address: elsewhere, token: "not-for-others"))
    } throws: { error in
      guard case LumkinServer.Failure.unexpected(status: 302) = error else { return false }
      return true
    }
  }
}
