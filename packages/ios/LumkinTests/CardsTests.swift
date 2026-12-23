import SwiftUI
import Testing
import WebKit

@testable import Lumkin

private func shown(_ view: some View) throws -> UIWindow {
  let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
  let window = UIWindow(windowScene: scene)
  window.rootViewController = UIHostingController(rootView: view)
  window.makeKeyAndVisible()
  return window
}

@Observable private final class Waiting {
  var cards: [OpenCard]

  init(_ cards: [OpenCard]) { self.cards = cards }
}

private struct Pinned: View {
  let waiting: Waiting

  var body: some View {
    Dock(
      writing: Writing(draft: .constant(""), cards: waiting.cards), label: "Write to Lumkin",
      isOffline: false, ground: .bg)
  }
}

private final class Sheet {
  let page: CardPage
  private let window: UIWindow

  init(_ card: OpenCard, as session: Session, at address: URL? = nil) throws {
    let address = address ?? LumkinServer(address: session.address).page(of: card)
    page = CardPage(card, at: address, as: session)
    window = try shown(CardSheet(page: page))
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
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct CardsTests {
  private let title = "Connect Google"

  private func askingForGoogle(
    _ use: (Session, LiveThreads, OpenCard) async throws -> Void
  ) async throws {
    let session = try await RealLumkin.session()

    try await following(as: session) { threads in
      try await RealLumkin.say("Connect my calendar.")
      try await until("The card waits") { threads.main.cards.contains { $0.title == title } }
      try await use(
        session, threads, try #require(threads.main.cards.first { $0.title == title }))
      try await until("The card has gone") {
        !threads.main.cards.contains { $0.title == title }
      }
    }
  }

  @Test func opensTheRealCardSignedInUntilItIsAnswered() async throws {
    try await askingForGoogle { session, _, card in
      let sheet = try Sheet(card, as: session)

      try await until("The card has loaded") { sheet.page.isReady }
      #expect(sheet.page.height > CardPage.unknownHeight)
      #expect(try await sheet.read("document.body.innerText")?.contains(title) == true)
      #expect(try await sheet.read("location.pathname") == "/asks/\(card.id)")
      try await sheet.press("Not now")
    }
  }

  @Test func handsLinksToTheAppInsteadOfLeavingTheCard() async throws {
    try await askingForGoogle { session, _, card in
      let sheet = try Sheet(card, as: session)

      try await until("The card has loaded") { sheet.page.isReady }
      _ = try await sheet.page.web.callJavaScript("location.href = '/sign-in'")
      _ = try await sheet.page.web.callJavaScript("location.href = '/connections/google/start'")
      try await until("The app hears about the link") { sheet.page.link == .google }
      #expect(try await sheet.read("location.pathname") == "/asks/\(card.id)")
      try await sheet.press("Not now")
    }
  }

  @Test func letsGoOfACardOnceItsSheetIsGone() async throws {
    try await askingForGoogle { session, _, card in
      weak var kept: CardPage?
      var sheet: Sheet? = try Sheet(card, as: session)
      kept = sheet?.page

      try await until("The card has loaded") { sheet?.page.isReady == true }
      try await sheet?.press("Not now")
      sheet = nil
      try await until("The page has gone") { kept == nil }
    }
  }

  @Test func saysWhenACardDoesNotOpen() async throws {
    let session = try await RealLumkin.session()
    let card = OpenCard(id: "card", mark: .google, title: title)
    let nowhere = try Sheet(card, as: session, at: session.address.url.appending(path: "nowhere"))
    let signedOut = try Sheet(card, as: Session(address: session.address, token: "none"))

    try await until("An error is a failure") { nowhere.page.hasFailed }
    try await until("Being signed out is a failure") { signedOut.page.hasFailed }
  }

  @Test func closesACardThatWasAnswered() async throws {
    let google = OpenCard(id: "google", mark: .google, title: title)
    let search = OpenCard(id: "search", mark: .parallel, title: "Turn on web search")
    let waiting = Waiting([google, search])
    let window = try shown(Pinned(waiting: waiting))
    var isOpen: Bool { window.rootViewController?.presentedViewController != nil }

    try await until("The cards are there") { window.button(title) != nil }
    try window.press(title)
    try await until("The card opens") { isOpen }
    waiting.cards = [google]
    try await Task.sleep(for: .milliseconds(300))
    #expect(isOpen)
    waiting.cards = []
    try await until("The card closes") { !isOpen }
  }

  @Test func keepsTheSessionFromThePage() throws {
    func cookie(_ address: String) throws -> HTTPCookie {
      let session = Session(address: try #require(ServerAddress(address)), token: "token")
      return try #require(LumkinServer(address: session.address).cookie(of: session))
    }
    let hosted = try cookie("https://lumkin.example.com")
    let local = try cookie("http://localhost:7000")

    #expect(hosted.isHTTPOnly && hosted.isSecure && hosted.domain == "lumkin.example.com")
    #expect(local.isHTTPOnly && !local.isSecure && local.value == "token")
  }

  @Test func startsAGoogleSignInThatComesBackToTheApp() async throws {
    let session = try await RealLumkin.session()
    let lumkin = LumkinServer(address: session.address)
    let client = "lumkin-tests.apps.googleusercontent.com"

    try await RealLumkin.page(
      "POST", "connections/google/client", ["clientId": client, "secret": "test-secret"])
    let start = try await lumkin.startSignIn(at: "connections/google/start", as: session)
    let asked = try #require(URLComponents(url: start, resolvingAgainstBaseURL: false)?.queryItems)

    #expect(start.host() == "accounts.google.com")
    #expect(asked.first { $0.name == "client_id" }?.value == client)
    #expect(asked.first { $0.name == "state" }?.value?.hasPrefix("app.") == true)
    await #expect(throws: LumkinServer.Failure.self) {
      let forged = try #require(URL(string: "lumkin://google?state=someone-elses&code=1"))
      try await lumkin.finishGoogleSignIn(with: forged, as: session)
    }
  }

  @Test func knowsWhichLinksToFollow() throws {
    let lumkin = try #require(ServerAddress("https://lumkin.example.com"))
    func link(_ address: String) throws -> CardLink? {
      CardLink(try #require(URL(string: address)), on: lumkin)
    }

    #expect(try link("https://lumkin.example.com/connections/google/start") == .google)
    #expect(try link("https://lumkin.example.com/connections/parallel/start") == .parallel)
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

    #expect(read.asks.compactMap(\.card).map(\.title) == ["Lumkin needs something from you"])
  }
}
