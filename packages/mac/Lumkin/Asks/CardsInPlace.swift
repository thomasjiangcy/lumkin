import SwiftUI

extension EnvironmentValues {
  @Entry var tallestCard: CGFloat = .infinity
  @Entry var closesCardsWithEscape = true
}

extension KeyboardShortcut? {
  static var card: KeyboardShortcut? { nil }
}

struct CardsInPlace: View {
  let writing: Writing
  let cards: ShownCards

  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.openURL) private var openURL
  @AccessibilityFocusState private var isRead: Bool

  var body: some View {
    ZStack(alignment: .top) {
      if let page = cards.opened {
        OpenedCard(page: page, close: cards.close)
          .modifier(HidesSpareScrollbar(page: page))
          .id(ObjectIdentifier(page))
          .transition(.opacity)
      } else if let question = cards.asked {
        AskedCard(question: question, writing: writing, cards: cards).id(question.id)
          .transition(.opacity)
      } else {
        PinnedRows(cards: writing.rows(beside: cards)) {
          cards.open($0, in: writing, openURL: openURL)
        }
        .transition(.opacity)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityFocused($isRead)
    .modifier(CardPaper())
    .animation(still ? nil : .change, value: cards.id)
    .onChange(of: cards.id) { isRead = true }
  }
}

struct FirstCard: View {
  let page: CardPage
  let close: (() -> Void)?

  var body: some View {
    OpenedCard(page: page, close: close)
      .modifier(HidesSpareScrollbar(page: page))
      .id(ObjectIdentifier(page))
      .modifier(ScrollsWithWindow())
      .modifier(CardPaper())
      .environment(\.tallestCard, .infinity)
  }
}

struct OpensFirstCard: ViewModifier {
  let main: Conversation?

  func body(content: Content) -> some View {
    content.onChange(of: first, initial: true) {
      if let first, let writing = main?.writing, let cards = writing.shown,
        cards.first == nil, cards.opened == nil
      {
        cards.first = writing.page(first)
      }
    }
  }

  private var first: OpenCard? {
    guard let main, main.items.isEmpty, main.writing?.isClosed == true else { return nil }
    return main.writing?.broken.first { !$0.needsPasskey }
  }
}

extension Writing {
  func rows(beside cards: ShownCards) -> [OpenCard] {
    waiting.filter { $0.id != cards.first?.id }
  }
}

struct FitsCard: ViewModifier {
  let height: CGFloat

  @Environment(\.tallestCard) private var tallest

  func body(content: Content) -> some View { content.frame(height: min(height, tallest)) }
}

struct CloseButton: View {
  let close: () -> Void

  @Environment(\.closesCardsWithEscape) private var takesEscape

  var body: some View {
    Button(action: close) {
      Icon(image: .chevronRight, size: 16).rotationEffect(.degrees(90)).foregroundStyle(.ink3)
        .padding(.space8)
        .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
    .padding([.horizontal, .bottom], -.space8)
    .keyboardShortcut(takesEscape ? .cancelAction : nil)
    .accessibilityLabel(.Words.buttonsClose)
    .help(Text(.Words.buttonsClose))
  }
}
