import SwiftUI
import Testing
import WebKit

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct OpenLumkinTests {
  private func opened(on server: LumkinServer) throws -> (Account, OpenLumkin) {
    let saved = SavedSession(service: "test-\(UUID().uuidString)")
    try saved.save(server.session)
    let account = Account(saved: saved, drafts: try .some(), files: .some())
    return (account, OpenLumkin(to: server.session, for: account, telling: Notices.quiet))
  }

  @Test func followsBehindAClosedWindowWithoutMarkingAnythingRead() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)
    defer { try? account.forget() }
    let main = open.lumkin.threads.main

    open.follow()
    try await until("It's connected") { open.lumkin.connection == .connected }
    try await RealLumkin.say("What's on today?")
    try await until("The reply arrives") { main.said.last == "Nothing is planned." }
    try await Task.sleep(for: .milliseconds(500))
    #expect(!main.isRead)

    open.lumkin.threads.hasWindow = true
    open.lumkin.threads.isSeen = true
    try await until("It's read") { main.isRead }
    open.leave()
  }

  @Test func waitsForWhatYouAreWritingBeforeUpdating() async throws {
    let (account, open) = try opened(on: await RealLumkin.connected())
    defer { try? account.forget() }
    let composer = open.lumkin.threads.main.composer

    #expect(open.isQuiet)
    composer.draft = "Half a message"
    #expect(!open.isQuiet)
    composer.draft = ""
    #expect(open.isQuiet)
    open.hasSheet = true
    #expect(!open.isQuiet)
    open.hasSheet = false
    open.open(nook: "list")
    #expect(!open.isQuiet)
  }

  @Test func showsTheBrowserLumkinIsUsing() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)
    defer { try? account.forget() }
    await account.pages.httpCookieStore.setCookie(try #require(server.cookie))
    let address = server.address.url.appending(path: "live/main")
    let window = try shown(LiveWindow(connected: open, address: address).followsLanguage())
    defer { window.hide() }

    try await until("The page is shown") { open.livePages[address]?.isReady == true }
    let page = try #require(open.livePages[address])
    #expect(!open.isQuiet)

    try await until("It says the browser is closed") {
      try await page.web.callJavaScript("return document.querySelector('a[href]') !== null")
        as? Bool == true
    }
    _ = try await page.web.callJavaScript("document.querySelector('a[href]').click()")
    try await until("It goes back to the thread") { page.isLeft }

    window.hide()
    try await until("It has let go") { open.isQuiet }
  }

  @Test func sendsWhatYouTypeInTheWindow() async throws {
    let (account, open) = try opened(on: await RealLumkin.connected())
    defer { try? account.forget() }
    let window = try shown(ReadingView(connected: open, presence: Presence()).followsLanguage())

    open.follow()
    try await until("It's ready to type") { window.firstResponder is TypingView }
    let field = try #require(window.firstResponder as? TypingView)
    field.insertText("What's on today?", replacementRange: field.selectedRange())
    field.insertNewline(nil)
    try await until("The reply shows") {
      window.all(SelectingView.self).last?.string == "Nothing is planned."
    }
    #expect(field.string.isEmpty)
    open.leave()
  }

  @Test func usesTheMenusWhereYouAreTyping() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)
    defer { try? account.forget() }
    let window = try shown(ReadingView(connected: open, presence: Presence()).followsLanguage())
    let threads = open.lumkin.threads

    open.follow()
    try await until("You can type") { window.firstResponder is TypingView }
    threads.isSeen = true
    let field = try #require(window.firstResponder as? TypingView)
    try await until("It has loaded") { open.written === threads.main }

    let reply = try #require(
      await server.read("main", after: nil).events.last {
        if case .responded = $0.what { true } else { false }
      })
    threads.open(on: reply.id)
    let side = try #require(threads.side)
    try await until("You're typing in the thread") {
      open.written === side && window.firstResponder !== field
    }
    window.makeFirstResponder(field)
    try await until("You're typing in the main one") { open.written === threads.main }

    open.hasSheet = true
    #expect(open.written == nil)
    open.hasSheet = false
    threads.close()
    #expect(open.written === threads.main)
    open.leave()
  }

  @Test func signsOut() async throws {
    let (account, open) = try opened(on: await RealLumkin.connected())

    open.follow()
    open.signOut()
    try await until("It's signed out") { account.session == nil }
    #expect(!open.signOutFailed)
    open.leave()
  }

  @Test func saysWhenItCannotSignOut() async throws {
    let (account, open) = try opened(on: .nowhere)

    open.signOut()
    try await until("It says so") { open.signOutFailed }
    #expect(account.session != nil)

    open.forget()
    #expect(account.session == nil)
  }

  @Test func noticesWhenItsSessionEnds() async throws {
    let server = try await RealLumkin.connected()
    let (account, open) = try opened(on: server)

    open.follow()
    try await until("It's connected") { open.lumkin.connection == .connected }
    try await server.end()
    try await until("It's signed out") { account.session == nil }
    #expect(account.endedByLumkin)
  }
}
