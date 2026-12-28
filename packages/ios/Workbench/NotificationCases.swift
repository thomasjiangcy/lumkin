import SwiftUI

private let setUp = OpenCard(id: "notifications", mark: .bell, title: "Set up notifications")
private let google = OpenCard(id: "google", mark: .google, title: "Connect Google")

private func page(of card: OpenCard) -> CardPage {
  guard let address = URL(string: "http://localhost:5183/__workbench/ReconnectPage/\(card.id)")
  else { preconditionFailure("\(card.id) has no sample page") }

  return CardPage(card, at: address)
}

private let asked =
  trip + [
    you("20", "What time is dinner on Friday?"),
    lumkin("21", "Seven, at Kawakami-an. It's a table for four."),
  ]

private struct Offered: View {
  var cards: [OpenCard] = []
  var opened: String?

  @State private var isOffered: Bool

  init(cards: [OpenCard] = [], opened: String? = nil, isOffered: Bool = true) {
    self.cards = cards
    self.opened = opened
    _isOffered = State(initialValue: isOffered)
  }

  var body: some View {
    ReadingScreen(
      main: Conversation(items: asked, writing: writing(cards, isOffered && opened == nil)),
      side: Conversation(items: family, writing: writing([], isOffered)),
      opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false),
      actions: ReadingScreen.Actions(turnOnNotifications: { isOffered = true }))
  }

  private func writing(_ cards: [OpenCard], _ isOffered: Bool) -> Writing {
    let answered = { self.isOffered = false }

    return Writing(
      draft: .constant(""), cards: cards, page: page,
      offer: isOffered ? Offer(turnOn: answered, putOff: answered) : nil)
  }
}

private struct Opened: View {
  @State private var isOpen = false

  var body: some View {
    Offered(cards: [setUp], isOffered: false)
      .sheet(isPresented: $isOpen) { CardSheet(page: page(of: setUp)) }
      .task { isOpen = true }
  }
}

let notifications = [
  Case("Notifications/offer", Offered()),
  Case("Notifications/offer-thread", Offered(opened: "3")),
  Case("Notifications/offer-and-card", Offered(cards: [google])),
  Case("Notifications/set-up", Offered(cards: [setUp], isOffered: false)),
  Case("Notifications/open-set-up", Opened()),
]
