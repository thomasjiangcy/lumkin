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

  @Environment(\.openURL) private var openURL
  @Environment(\.openWindow) private var openWindow
  @AccessibilityFocusState private var isRead: Bool
  @State private var slow: ObjectIdentifier?

  var body: some View {
    ZStack(alignment: .top) {
      if let page = cards.opened {
        OpenedCard(page: page, close: cards.close)
          .modifier(HidesSpareScrollbar(page: page))
          .id(ObjectIdentifier(page))
          .frame(height: page.canShow ? nil : 0, alignment: .top)
          .opacity(page.canShow ? 1 : 0)
          .accessibilityHidden(!page.canShow)
          .transition(.asymmetric(insertion: .opacity, removal: .identity))
      } else if let question = cards.asked {
        AskedCard(question: question, writing: writing, cards: cards).id(question.id)
          .transition(.asymmetric(insertion: .opacity, removal: .identity))
      }
      if cards.grown == nil {
        PinnedRows(cards: rows) { cards.open($0, in: writing, openURL: openURL) }
          .transition(.asymmetric(insertion: .opacity, removal: .identity))
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityFocused($isRead)
    .modifier(CardPaper())
    .onChange(of: cards.grown) { isRead = true }
    .onChange(of: cards.opened?.link) { _, link in
      guard case .live(let address) = link else { return }
      openWindow(id: LiveWindow.id, value: address)
      cards.opened?.link = nil
    }
    .modifier(NoticesWaiting(page: cards.opened, slow: $slow))
  }

  private var rows: [OpenCard] {
    let isSlow = cards.opened.map { ObjectIdentifier($0) == slow } ?? false

    return writing.rows(beside: cards).map {
      isSlow && $0.id == cards.opened?.id ? $0.working : $0
    }
  }
}

struct MovesWithCards: ViewModifier {
  let cards: ShownCards?

  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    content.animation(
      still ? nil : cards?.grown == nil ? .leave : .change, value: cards?.grown)
  }
}

extension ShownCards {
  fileprivate var grown: String? { asked?.id ?? (opened?.canShow == true ? opened?.id : nil) }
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

struct ArrivesWithCard: ViewModifier {
  let page: CardPage?

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var slow: ObjectIdentifier?
  @State private var ready: ObjectIdentifier?

  func body(content: Content) -> some View {
    content
      .transaction { if isHidden { $0.animation = nil } }
      .opacity(isHidden ? 0 : 1)
      .animation(still || isHidden ? nil : .arrive, value: isHidden)
      .modifier(NoticesWaiting(page: page, slow: $slow))
      .task(id: page?.canShow) {
        if let page, page.canShow { ready = ObjectIdentifier(page) }
      }
  }

  private var isHidden: Bool {
    page.map { ![slow, ready].contains(ObjectIdentifier($0)) } ?? false
  }
}

private struct NoticesWaiting: ViewModifier {
  let page: CardPage?
  @Binding var slow: ObjectIdentifier?

  func body(content: Content) -> some View {
    content.task(id: page.map(ObjectIdentifier.init)) {
      guard let page else { return }

      do {
        try await Task.sleep(for: .seconds(TimeInterval.wait))
        slow = ObjectIdentifier(page)
        try await Task.sleep(for: .seconds(5))
        page.showAnyway()
      } catch {}
    }
  }
}

extension OpenCard {
  fileprivate var working: OpenCard {
    OpenCard(
      id: id, mark: mark, title: title, path: path, needsPasskey: needsPasskey,
      isProblem: isProblem, isWorking: true)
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
    .accessibilityLabel(.Words.buttonsClose)
    .help(Text(.Words.buttonsClose))
    .background {
      Button(.Words.buttonsClose) { withTransaction(\.disablesAnimations, true, close) }
        .keyboardShortcut(takesEscape ? .cancelAction : nil)
        .opacity(0)
        .accessibilityHidden(true)
    }
  }
}
