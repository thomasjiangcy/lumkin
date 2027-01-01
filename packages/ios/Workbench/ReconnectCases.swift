import SwiftUI

private func lost(_ id: String, _ mark: OpenCard.Mark, _ title: String) -> OpenCard {
  OpenCard(id: id, mark: mark, title: title, isProblem: true)
}

private let model = lost("model", .openai, "ChatGPT plan is disconnected")
private let another = lost("model-another", .openai, "ChatGPT plan is disconnected")
private let telegram = lost("telegram", .telegram, "@lumkin_home_bot is disconnected")
private let whatsapp = lost("whatsapp", .messageCircle, "WhatsApp is disconnected")
private let transcription = lost("transcription", .audioLines, "Cloudflare is disconnected")
private let account = lost(
  "transcription-account", .audioLines, "Cloudflare needs your attention")
private let first = OpenCard(id: "first", mark: .flame, title: "Connect a provider")
private let google = OpenCard(id: "google", mark: .google, title: "Connect Google")

private func page(of card: OpenCard) -> CardPage {
  guard let address = URL(string: "http://localhost:5183/__workbench/ReconnectPage/\(card.id)")
  else { preconditionFailure("\(card.id) has no sample page") }

  return CardPage(card, at: address)
}

private let signedOut = ModelFailure(
  message: "", reason: "AuthenticationError", resetAt: nil, provider: "chatgpt_plan")

private let unanswered =
  trip + [
    you("20", "What time is dinner on Friday?"),
    ThreadItem(id: "21", kind: .failed(FailureWords(signedOut, Clock()))),
  ]

private struct Lost: View {
  var items = unanswered
  var cards: [OpenCard] = []
  var side: [OpenCard] = []
  var opened: String?
  var isClosed = false
  var shown = ShownCards()

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items,
        writing: Writing(
          draft: .constant(""), isClosed: isClosed, cards: cards, shown: shown, page: page)),
      side: Conversation(
        items: family + unanswered.suffix(2),
        writing: Writing(draft: .constant(""), broken: side, page: page)),
      opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}

private struct Opened: View {
  let card: OpenCard
  var step: String?

  @State private var shown = ShownCards()

  var body: some View {
    Lost(
      items: card.id == "first" ? [] : unanswered, cards: [card], isClosed: card.id == "first",
      shown: shown
    )
    .task { shown.opened = sample }
  }

  private var sample: CardPage {
    page(
      of: OpenCard(
        id: step ?? card.id, mark: card.mark, title: card.title, isProblem: card.isProblem))
  }
}

let reconnecting = [
  Case("Reconnect/model", Lost(cards: [model])),
  Case("Reconnect/thread", Lost(items: trip, side: [model], opened: "3")),
  Case("Reconnect/beside", Lost(cards: [model], side: [model], opened: "3")),
  Case("Reconnect/telegram", Lost(items: trip, cards: [telegram])),
  Case("Reconnect/whatsapp", Lost(items: trip, cards: [whatsapp])),
  Case("Reconnect/several", Lost(cards: [model, telegram, google])),
  Case("Reconnect/first", Lost(items: [], cards: [first], isClosed: true)),
  Case("Reconnect/open-first", Opened(card: first)),
  Case("Reconnect/open-model", Opened(card: model)),
  Case("Reconnect/open-model-another", Opened(card: another)),
  Case("Reconnect/open-model-signing-in", Opened(card: model, step: "model-signing-in")),
  Case("Reconnect/open-telegram", Opened(card: telegram)),
  Case("Reconnect/open-telegram-token", Opened(card: telegram, step: "telegram-token")),
  Case("Reconnect/open-telegram-guest", Opened(card: telegram, step: "telegram-guest")),
  Case("Reconnect/open-transcription", Opened(card: transcription)),
  Case("Reconnect/open-transcription-account", Opened(card: account)),
]
