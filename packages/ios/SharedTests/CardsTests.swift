import SwiftUI
import Testing
import WebKit

@testable import Lumkin

@Observable private final class Waiting {
  var cards: [OpenCard]
  let shown = ShownCards()
  let page: (OpenCard) -> CardPage

  init(
    _ cards: [OpenCard],
    page: @escaping (OpenCard) -> CardPage = { CardPage($0, at: URL(filePath: "/")) }
  ) {
    (self.cards, self.page) = (cards, page)
  }
}

private struct Pinned: View {
  let waiting: Waiting

  var body: some View {
    Dock(
      writing: Writing(
        draft: .constant(""), cards: waiting.cards, shown: waiting.shown, page: waiting.page),
      label: "Write to Lumkin",
      isOffline: false, ground: .bg)
  }
}

final class Sheet {
  let page: CardPage
  let window: ShownWindow

  init(_ card: OpenCard, on server: LumkinServer, at address: URL? = nil) throws {
    let address = address ?? server.page(of: card)
    page = CardPage(card, at: address, on: server)
    window = try shown(OpenedCard(page: page) {})
  }

  func read(_ script: String) async throws -> String? {
    try await page.web.callJavaScript("return \(script)") as? String
  }

  func press(_ words: String) async throws {
    _ = try await page.web.callJavaScript(
      """
      [...document.querySelectorAll("button, a")]
        .find((button) => button.textContent.trim() === words).click()
      """, arguments: ["words": words])
  }

  func skip(in thread: LiveThread) async throws {
    try await press("Not now")
    try await until("The card has gone") { !thread.cards.contains(page.card) }
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct CardsTests {
  private let title = "Connect Google"

  private func askingForGoogle(
    _ use: (LumkinServer, LiveThread, OpenCard) async throws -> Void
  ) async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      try await RealLumkin.say("Connect my calendar.")
      try await until("The card waits") { lumkin.threads.main.cards.contains { $0.title == title } }
      try await use(
        server, lumkin.threads.main,
        try #require(lumkin.threads.main.cards.first { $0.title == title }))
    }
  }

  @Test func opensTheRealCardSignedInUntilItIsAnswered() async throws {
    try await askingForGoogle { server, thread, card in
      let sheet = try Sheet(card, on: server)

      try await until("The card has loaded") { sheet.page.isReady }
      #expect(sheet.page.height > CardPage.unknownHeight)
      #expect(try await sheet.read("document.body.innerText")?.contains(title) == true)
      #expect(try await sheet.read("location.pathname") == "/asks/\(card.id)")
      try await sheet.skip(in: thread)
    }
  }

  @Test func letsGoOfTheCardOnceClosed() async throws {
    try await askingForGoogle { server, thread, card in
      let waiting = Waiting([card]) { CardPage($0, at: server.page(of: $0), on: server) }
      let window = try shown(Pinned(waiting: waiting))

      try await until("The row is there") { window.button(title) != nil }
      try await letsGo {
        try window.press(title)
        let page = try #require(waiting.shown.opened)
        try await until("The card has loaded") { page.isReady }
        waiting.shown.close()
        try await until("It closes") { !window.isShowingCard }
        return page
      }
      let sheet = try Sheet(card, on: server)
      try await until("The card has loaded") { sheet.page.isReady }
      try await sheet.skip(in: thread)
    }
  }

  @Test func handsLinksToTheAppInsteadOfLeavingTheCard() async throws {
    try await askingForGoogle { server, thread, card in
      let sheet = try Sheet(card, on: server)

      try await until("The card has loaded") { sheet.page.isReady }
      _ = try await sheet.page.web.callJavaScript("location.href = '/sign-in'")
      _ = try await sheet.page.web.callJavaScript("location.href = '/connections/google/start'")
      try await until("The app tries the sign-in") {
        sheet.window.says("That sign-in didn't finish")
      }
      #expect(try await sheet.read("location.pathname") == "/asks/\(card.id)")
      try await sheet.skip(in: thread)
    }
  }

  @Test func handsTheCardOnlyTheFileThatWasPicked() async throws {
    let file = CardFile()
    let key = URL.temporaryDirectory.appending(path: "AuthKey_ABCDE12345.p8")

    for answer in [nil, key] {
      let picked = Task { await file.pick() }
      try await until("The picker opens") { file.isPicking }
      file.isPicking = false
      file.finish(with: answer)
      #expect(await picked.value == answer)
    }
  }

  @Test func letsGoOfACardOnceItsSheetIsGone() async throws {
    try await askingForGoogle { server, thread, card in
      weak var kept: CardPage?
      var sheet: Sheet? = try Sheet(card, on: server)
      kept = sheet?.page

      try await until("The card has loaded") { sheet?.page.isReady == true }
      try await sheet?.skip(in: thread)
      sheet?.window.hide()
      sheet = nil
      try await until("The page has gone") { kept == nil }
    }
  }

  @Test func saysWhenACardDoesNotOpen() async throws {
    let server = try await RealLumkin.connected()
    let card = OpenCard(id: "card", mark: .google, title: title)
    let nowhere = try Sheet(card, on: server, at: server.address.url.appending(path: "nowhere"))
    let signedOut = try Sheet(card, on: .signedOut(at: server.address))

    try await until("An error is a failure") { nowhere.page.hasFailed }
    try await until("Being signed out is a failure") { signedOut.page.hasFailed }
  }

  @Test func closesACardThatWasAnswered() async throws {
    let google = OpenCard(id: "google", mark: .google, title: title)
    let search = OpenCard(id: "search", mark: .globe, title: "Get more web searches")
    let waiting = Waiting([google, search])
    let window = try shown(Pinned(waiting: waiting))

    try await until("The cards are there") { window.button(title) != nil }
    try window.press(title)
    try await until("The card opens") { window.isShowingCard }
    waiting.cards = [google]
    try await Task.sleep(for: .milliseconds(300))
    #expect(window.isShowingCard)
    waiting.cards = []
    try await until("The card closes") { !window.isShowingCard }
  }

  @Test func keepsTheSessionFromThePage() throws {
    func cookie(_ address: String) throws -> HTTPCookie {
      let session = Session(address: try #require(ServerAddress(address)), token: "token")
      return try #require(LumkinServer(session).cookie)
    }
    let hosted = try cookie("https://lumkin.example.com")
    let local = try cookie("http://localhost:7000")

    #expect(hosted.isHTTPOnly && hosted.isSecure && hosted.domain == "lumkin.example.com")
    #expect(local.isHTTPOnly && !local.isSecure && local.value == "token")
  }

  @Test func startsAGoogleSignInThatComesBackToTheApp() async throws {
    let server = try await RealLumkin.connected()
    let client = "lumkin-tests.apps.googleusercontent.com"

    try await RealLumkin.page(
      "POST", "connections/google/client", ["clientId": client, "secret": "test-secret"])
    let start = try await server.startSignIn(at: "connections/google/start")
    let asked = try #require(URLComponents(url: start, resolvingAgainstBaseURL: false)?.queryItems)

    #expect(start.host() == "accounts.google.com")
    #expect(asked.first { $0.name == "client_id" }?.value == client)
    #expect(asked.first { $0.name == "state" }?.value?.hasPrefix("app.") == true)
    await #expect(throws: LumkinServer.Failure.self) {
      let forged = try #require(URL(string: "lumkin://google?state=someone-elses&code=1"))
      try await server.finishGoogleSignIn(with: forged)
    }
  }

  @Test func knowsWhichLinksToFollow() throws {
    let lumkin = try #require(ServerAddress("https://lumkin.example.com"))
    func link(_ address: String) throws -> CardLink? {
      CardLink(try #require(URL(string: address)), on: lumkin)
    }

    let start = "https://lumkin.example.com/connections/google/start"
    #expect(try link(start) == .google([]))
    #expect(try link("\(start)?ask=card") == .google([URLQueryItem(name: "ask", value: "card")]))
    #expect(try link("https://lumkin.example.com/connections/parallel/start") == .parallel)
    let page = try #require(URL(string: "https://lumkin.example.com/live/t1"))
    #expect(try link("https://lumkin.example.com/live/t1") == .live(page))
    #expect(try link("https://example.com/live/t1") != .live(page))
    #expect(try link("https://lumkin.example.com/sign-in") == nil)
    #expect(try link("tel:123") == nil)
    let bot = try #require(URL(string: "https://t.me/BotFather"))
    #expect(try link("https://t.me/BotFather") == .elsewhere(bot))
  }

  @Test func readsAThreadWhoseCardsItCannotOpen() throws {
    let read = try JSONDecoder().decode(
      ThreadRead.self,
      from: Data(
        """
        {"parent": null, "showSteps": true, "earlier": null, "readUpTo": null, "events": [],
         "waiting": [], "threads": [], "asks": [
          {"toolCallId": "old", "kind": "google"},
          {"id": "new", "toolCallId": "new", "kind": "something-new"}]}
        """.utf8))

    #expect(read.asks.compactMap(\.value?.card).map(\.title) == ["Lumkin needs something from you"])
  }

  @Test(arguments: [
    (
      #""kind": "switch-model", "to": {"provider": "new_plan", "name": null}"#,
      "Switch to another model?"
    ),
    (#""kind": "switch-model", "to": {"provider": "new_plan", "name": "Nova"}"#, "Switch to Nova?"),
    (
      #""kind": "disconnect", "from": {"kind": "model", "provider": "new_plan"}"#,
      "Disconnect this?"
    ),
    (#""kind": "disconnect", "from": {"kind": "something-new"}"#, "Disconnect this?"),
    (
      #""kind": "share", "what": {"kind": "something-new", "name": "Nova"}, "with": {"name": "Ana"}"#,
      "Lumkin needs something from you"
    ),
    (#""kind": "permission", "permission": "something_new""#, "Let Lumkin do one more thing?"),
    (#""kind": "permission", "permission": "read_files""#, "Let Lumkin read your Drive?"),
    (#""kind": "google-drive", "page": "https://example.com""#, "Turn on Google Drive?"),
  ])
  func titlesCards(json: String, title: String) throws {
    let asked = try JSONDecoder().decode(
      Ask.self, from: Data(#"{"id": "1", \#(json)}"#.utf8))

    #expect(asked.card.title == title)
  }

  @Test(arguments: [
    (#""kind": "model", "refused": true"#, "Your model is disconnected"),
    (#""kind": "transcription", "problem": "refused""#, "Transcription is disconnected"),
    (#""kind": "transcription", "problem": "account""#, "Transcription needs your attention"),
  ])
  func titlesServicesNewerThanTheApp(service: String, title: String) throws {
    let read = try JSONDecoder().decode(
      Service.self, from: Data(#"{"provider": "new_one", \#(service)}"#.utf8))

    #expect(read.broken?.title == title)
  }
}
