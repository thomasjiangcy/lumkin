import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Broken {
  var cards: [OpenCard]

  init(_ cards: [OpenCard]) { self.cards = cards }
}

private struct Pinned: View {
  let broken: Broken
  let page: CardPage

  var body: some View {
    Dock(
      writing: Writing(draft: .constant(""), broken: broken.cards, page: { _ in page }),
      label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

@Observable private final class Room { var width = 900.0 }

private struct Resized<Screen: View>: View {
  let room: Room
  @ViewBuilder let screen: Screen

  var body: some View { screen.frame(width: room.width) }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ReconnectTests {
  private let title = "OpenAI API is disconnected"

  @Test func asksToReconnectAModelInEveryThreadUntilItWorks() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      let read = try await server.read("main", after: nil)
      let reply = try #require(
        read.events.last { if case .responded = $0.what { true } else { false } })
      lumkin.threads.open(on: reply.id)
      let side = try #require(lumkin.threads.side)
      #expect(lumkin.broken(in: lumkin.threads.main) == [])

      try await RealLumkin.say("Are you signed in?")
      try await until("The model is disconnected") {
        lumkin.broken(in: lumkin.threads.main).map(\.title) == [title]
      }
      let card = try #require(lumkin.broken(in: side).first)
      #expect(card.title == title && card.isProblem)

      let sheet = try Sheet(card, on: server)
      try await until("The card has loaded") { sheet.page.isReady }
      #expect(try await sheet.read("location.pathname") == "/reconnect/model")
      #expect(try await sheet.read("document.body.innerText")?.contains(title) == true)
      try await sheet.press("Reconnect")
      try await until("It asks which provider") {
        try await sheet.read("document.body.innerText")?
          .contains("Which provider should Lumkin use?") == true
      }

      try await RealLumkin.page("POST", "connections/model", ["provider": "openai_api"])
      try await until("The model works again") { lumkin.broken(in: lumkin.threads.main).isEmpty }
      #expect(lumkin.broken(in: side).isEmpty)
    }
  }

  @Test func staysOpenUntilThePageIsDone() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      try await RealLumkin.say("Are you signed in?")
      try await until("The model is disconnected") {
        !lumkin.broken(in: lumkin.threads.main).isEmpty
      }
      let card = try #require(lumkin.broken(in: lumkin.threads.main).first)
      let page = CardPage(
        card, at: server.page(of: card), on: server)
      let broken = Broken([card])
      let window = try shown(Pinned(broken: broken, page: page))

      try await until("The row is there") { window.button(title) != nil }
      try window.press(title)
      try await until("The card has loaded") { page.isReady }
      broken.cards = []
      try await Task.sleep(for: .milliseconds(300))
      #expect(window.isShowingCard)

      try await RealLumkin.page("POST", "connections/model", ["provider": "openai_api"])
      try await until("The card closes") { !window.isShowingCard }
    }
  }

  @Test func showsAWideThreadsRowOnlyBesideTheMainThread() async throws {
    let card = OpenCard(
      id: "reconnect-model", mark: .openai, title: title, path: "reconnect/model",
      isProblem: true)
    let google = OpenCard(id: "google", mark: .google, title: "Connect Google")
    let window = try shown(
      ReadingScreen(
        main: Conversation(items: [], writing: Writing(draft: .constant(""))),
        side: Conversation(
          items: [], writing: Writing(draft: .constant(""), broken: [card], cards: [google])),
        opened: "event", connection: .connected, lumkin: "", signOutFailed: .constant(false),
        actions: ReadingScreen.Actions()
      )
      .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
      .frame(width: 900))

    try await until("The thread is beside the main one") { window.button("Connect Google") != nil }
    #expect(window.button(title) == nil)
  }

  @Test func closesAWideThreadsCardWhenTheThreadMoves() async throws {
    let google = OpenCard(id: "google", mark: .google, title: "Connect Google")
    let room = Room()
    let window = try shown(
      Resized(room: room) {
        ReadingScreen(
          main: Conversation(items: [], writing: Writing(draft: .constant(""))),
          side: Conversation(items: [], writing: Writing(draft: .constant(""), cards: [google])),
          opened: "event", connection: .connected, lumkin: "", signOutFailed: .constant(false),
          actions: ReadingScreen.Actions())
      }
      .environment(FileShelf(source: .lumkin(.nowhere, kept: .some()))))

    for width in [900.0, 400, 900] {
      room.width = width
      try await until("The row is there at \(width)") {
        window.rootViewController?.presentedViewController?.isBeingDismissed != true
          && window.canPress(google.title)
      }
      try window.press(google.title)
      try await until("The card opens at \(width)") { window.button("Close") != nil }
    }
  }

  @Test func saysOnlyInTheMainThreadWhatOtherThreadsCanDoWithout() {
    let services = [
      Service(kind: "model", provider: "claude_plan", refused: true),
      Service(kind: "telegram", account: "lumkin_bot", refused: true),
      Service(kind: "google", account: "ana@example.com", refused: true),
      Service(kind: "google", account: "bo@example.com", refused: true),
      Service(kind: "google", account: "cy@example.com", refused: false),
      Service(kind: "whatsapp", account: "+15550000001", problem: "blocked"),
      Service(kind: "transcription", provider: "cloudflare_workers_ai", problem: "account"),
    ]

    #expect(
      services.broken(inMain: true).map(\.path) == [
        "reconnect/model", "reconnect/telegram", "reconnect/google", "reconnect/google",
        "reconnect/whatsapp", "reconnect/transcription",
      ])
    #expect(Set(services.broken(inMain: true).map(\.id)).count == 6)
    #expect(services.broken(inMain: false).map(\.path) == ["reconnect/model"])
  }

  @Test func asksForAFirstModelInEveryThread() {
    #expect([Service]().broken(inMain: true).map(\.title) == ["Connect a provider"])
    #expect([Service]().broken(inMain: false).map(\.path) == ["reconnect/model"])
  }
}
