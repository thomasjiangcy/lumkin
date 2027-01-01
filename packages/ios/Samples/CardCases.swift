import SwiftUI

private let model = OpenCard(id: "model", mark: .flame, title: "Connect a model to think with")
private let google = OpenCard(id: "google", mark: .google, title: "Connect Google")
private let telegram = OpenCard(id: "telegram", mark: .telegram, title: "Connect Telegram")
private let transcription = OpenCard(
  id: "transcription", mark: .audioLines, title: "Let Lumkin transcribe audio")
private let search = OpenCard(id: "search", mark: .globe, title: "Get more web searches")
private let change = OpenCard(
  id: "switch", mark: .anthropic, title: "Switch to your Claude plan?")
private let permission = OpenCard(
  id: "permission", mark: .google, title: "Let Lumkin write drafts?")
private let lost = OpenCard(id: "lost", mark: .google, title: "Connect Google")

private func page(of card: OpenCard) -> CardPage {
  let sample = "http://localhost:5183/__workbench/AskPage/in-app-\(card.id)"
  guard let address = URL(string: card == lost ? "http://localhost:1/asks/lost" : sample) else {
    preconditionFailure("\(card.id) has no sample page")
  }

  return CardPage(card, at: address)
}

private let arrived = NewSignIn(
  id: "sign-in", device: Device(app: "chrome", system: "windows"),
  signedInAt: .now - 300)

private let asked =
  trip + [
    you("20", "Can you put the inn in my calendar?"),
    lumkin("21", "Yes, once Google is connected. I'll add it as soon as that's done."),
  ]

private struct Cards: View {
  var cards: [OpenCard]
  var items = asked
  var draft = ""
  var opened: String?
  var startsTyping = false
  var shown = ShownCards()

  var body: some View {
    SampleScreen(
      main: Conversation(
        items: items,
        writing: Writing(
          draft: .constant(draft), startsTyping: startsTyping, cards: opened == nil ? cards : [],
          shown: shown, page: page)),
      side: Conversation(
        items: family,
        writing: Writing(draft: .constant(""), cards: opened == nil ? [] : cards, page: page)),
      opened: opened)
  }
}

private struct Opened: View {
  let card: OpenCard

  @State private var shown = ShownCards()

  var body: some View {
    Cards(cards: [card], shown: shown).task { shown.opened = page(of: card) }
  }
}

private struct First: View {
  @State private var shown = ShownCards()

  var body: some View {
    SampleScreen(
      main: Conversation(
        items: [],
        writing: Writing(
          draft: .constant(""), isClosed: true, broken: [model], shown: shown, page: page)))
  }
}

private struct Asking: View {
  var fails = false
  var isOpen = false

  @State private var shown = ShownCards()
  @State private var signIns = [arrived]

  var body: some View {
    SampleScreen(
      main: Conversation(
        items: asked,
        writing: Writing(
          draft: .constant(""), cards: [google], shown: shown, page: page, newSignIns: signIns,
          answer: { _, _ in
            try await Task.sleep(for: .seconds(1))
            if fails { throw URLError(.notConnectedToInternet) }
            signIns = []
          }))
    )
    .task { if isOpen { shown.asked = .signIn(arrived) } }
  }
}

private func notice(_ step: ReleaseNotice.Step) -> ReleaseNotice {
  ReleaseNotice(
    version: "0.29.0", running: "0.28.0",
    news: [
      "Hold the microphone to talk", "Read an email and change it before it's sent",
      "Lumkin offers to take over what you do often",
    ], step: step)
}

private struct Releasing: View {
  let cards: [OpenCard]
  let updatedTo: String?
  let opensAtOnce: Bool

  @State private var shown = ShownCards()
  @State private var release: ReleaseNotice?

  init(
    release: ReleaseNotice? = nil, cards: [OpenCard] = [], updatedTo: String? = nil,
    opensAtOnce: Bool = false
  ) {
    self.opensAtOnce = opensAtOnce
    self.cards = cards
    self.updatedTo = updatedTo
    _release = State(initialValue: release)
  }

  var body: some View {
    SampleScreen(
      main: Conversation(
        items: asked,
        writing: Writing(
          draft: .constant(""), cards: cards, shown: shown, page: page, release: release,
          updatedTo: updatedTo,
          answerRelease: { _, answer in
            try await Task.sleep(for: .seconds(1))
            if opensAtOnce { throw URLError(.notConnectedToInternet) }
            release = answer == .update ? notice(.updating) : nil
          }))
    )
    .task { if opensAtOnce, let release { shown.asked = .release(release) } }
  }
}

private struct Answered: View {
  @State private var isAnswered = false

  var body: some View {
    Cards(
      cards: isAnswered ? [] : [change],
      items: isAnswered
        ? asked + [ThreadItem(id: "22", kind: .connected("Switched to your Claude plan"))] : asked
    )
    .task {
      try? await Task.sleep(for: .seconds(7))
      isAnswered = true
    }
  }
}

private struct Changing: View {
  @State private var shown: [OpenCard] = []

  var body: some View {
    Cards(cards: shown).task {
      for next in [[google], [google, transcription, change], [google, change], []] {
        try? await Task.sleep(for: .seconds(1.5))
        shown = next
      }
    }
  }
}

let cards = [
  Case("Cards/one", Cards(cards: [google])),
  Case("Cards/some", Cards(cards: [google, transcription, change])),
  Case("Cards/many", Cards(cards: [google, transcription, change, telegram, search, model])),
  Case("Cards/answered", Answered()),
  Case("Cards/changing", Changing()),
  Case("Cards/typing", Cards(cards: [google], startsTyping: true)),
  Case("Cards/thread", Cards(cards: [google], opened: "3")),
  Case("Cards/first", First()),
  Case("Cards/open-google", Opened(card: google)),
  Case("Cards/open-model", Opened(card: model)),
  Case("Cards/open-telegram", Opened(card: telegram)),
  Case("Cards/open-transcription", Opened(card: transcription)),
  Case("Cards/open-search", Opened(card: search)),
  Case("Cards/open-switch", Opened(card: change)),
  Case("Cards/open-permission", Opened(card: permission)),
  Case("Cards/new-sign-in", Asking()),
  Case("Cards/new-sign-in-open", Asking(isOpen: true)),
  Case("Cards/new-sign-in-fails", Asking(fails: true)),
  Case("Cards/release", Releasing(release: notice(.ready), cards: [google])),
  Case("Cards/release-open", Releasing(release: notice(.ready), opensAtOnce: true)),
  Case("Cards/release-updating", Releasing(release: notice(.updating))),
  Case("Cards/release-updated", Releasing(updatedTo: "0.29.0")),
  Case("Cards/release-failed", Releasing(release: notice(.failed), opensAtOnce: true)),
  Case("Cards/did-not-open", Opened(card: lost)),
]
