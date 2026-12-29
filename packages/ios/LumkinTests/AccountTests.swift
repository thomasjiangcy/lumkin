import Foundation
import Testing
import WebKit

@testable import Lumkin

@Suite(.serialized) final class AccountTests {
  private let saved = SavedSession(service: "test-\(UUID().uuidString)")
  private let drafts: Drafts
  private let files = KeptFiles.some()

  init() throws {
    drafts = try .some()
  }

  deinit {
    try? saved.forget()
  }

  @Test func staysConnectedWhenOpenedAgain() async throws {
    let account = Account(saved: saved, drafts: drafts, files: files)
    try await account.connect(with: RealLumkin.shownCode())
    let session = try #require(account.session)
    let reopened = try #require(Account(saved: saved, drafts: drafts, files: files).session)

    #expect(reopened == session)
    _ = try await LumkinServer(address: reopened.address).read("main", after: nil, as: reopened)
  }

  @Test func signingOutEndsTheSessionOnTheServerToo() async throws {
    let account = Account(saved: saved, drafts: drafts, files: files)
    try await account.connect(with: RealLumkin.shownCode())
    let session = try #require(account.session)
    let cookie = try #require(LumkinServer(address: session.address).cookie(of: session))
    await account.pages.httpCookieStore.setCookie(cookie)
    drafts.save(Draft(text: "Only for me"), for: "main")
    let file = SentFile(hash: "a", mediaType: "text/plain", name: "list.txt")
    let written = URL.temporaryDirectory.appending(path: UUID().uuidString)
    try Data("Only for me".utf8).write(to: written)
    try account.files.keep(written, at: account.files.place(for: file, hash: "a"))
    try await account.signOut()

    #expect(account.session == nil)
    try await until("Its pages are signed out") {
      await account.pages.httpCookieStore.allCookies().isEmpty
    }
    #expect(drafts.read("main") == Draft())
    #expect(!account.files.has(account.files.place(for: file, hash: "a")))
    #expect(Account(saved: saved, drafts: drafts, files: files).session == nil)
    await #expect {
      _ = try await LumkinServer(address: session.address).read("main", after: nil, as: session)
    } throws: { error in
      guard case LumkinServer.Failure.signedOut = error else { return false }
      return true
    }
  }

  @Test func aCodeConnectsOnlyOneDevice() async throws {
    let link = try await RealLumkin.shownCode()
    try await Account(saved: saved, drafts: drafts, files: files).connect(with: link)
    let another = Account(
      saved: SavedSession(service: "test-\(UUID().uuidString)"), drafts: drafts, files: files)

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
