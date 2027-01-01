import SwiftUI

@Observable final class ShownCards {
  enum Question: Identifiable {
    case signIn(NewSignIn), release(ReleaseNotice)

    var id: String {
      switch self {
      case .signIn(let signIn): signIn.id
      case .release: ReleaseNotice.card
      }
    }
  }

  var first: CardPage?
  var opened: CardPage? { didSet { if opened != nil { asked = nil } } }
  var asked: Question? { didSet { if asked != nil { opened = nil } } }
  var live: LivePage?
  @ObservationIgnored private var liveNext: LivePage?
  @ObservationIgnored private var reached: Goal?

  var id: String? { asked?.id ?? opened?.id }

  var isOpen: Bool { id != nil }

  func open(_ card: OpenCard, in writing: Writing, openURL: OpenURLAction) {
    if let signIn = writing.newSignIns.first(where: { $0.id == card.id }) {
      asked = .signIn(signIn)
      return
    }
    if let release = writing.release, card.id == ReleaseNotice.card {
      asked = .release(release)
      return
    }
    guard opened?.id != card.id else { return }
    let page = writing.page(card)

    if card.needsPasskey { openURL(page.address) } else { opened = page }
  }

  func leaveForLive() {
    guard let next = opened?.live else { return }

    liveNext = next
    opened = nil
  }

  func showLive() {
    live = liveNext
    liveNext = nil
  }

  func close() {
    opened = nil
    asked = nil
  }

  func closeAll() {
    first = nil
    close()
  }

  fileprivate func keep(only waiting: [OpenCard]) {
    let left = Set(waiting.map(\.id))
    func isOver(_ page: CardPage) -> Bool { !left.contains(page.id) && !page.staysUntilDone }

    if let first, isOver(first) { self.first = nil }
    if let opened, isOver(opened) { self.opened = nil }
    if let id = asked?.id, !left.contains(id) { asked = nil }
  }

  fileprivate func reachGoal(of writing: Writing) {
    guard let goal = writing.goal, goal != reached,
      let signIn = writing.newSignIns.first(where: { $0.id == goal.id })
    else { return }

    reached = goal
    asked = .signIn(signIn)
  }
}

struct AskedCard: View {
  let question: ShownCards.Question
  let writing: Writing
  let cards: ShownCards

  var body: some View {
    switch question {
    case .signIn(let signIn):
      NewSignInCard(signIn: signIn, answer: writing.answer, close: close)
    case .release(let release):
      ReleaseCard(release: release, answer: writing.answerRelease, close: close)
    }
  }

  private func close() { if cards.asked?.id == question.id { cards.asked = nil } }
}

struct FollowsCards: ViewModifier {
  let writing: Writing
  let cards: ShownCards

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var before = 0

  func body(content: Content) -> some View {
    content
      .animation(making, value: writing.waiting)
      .onChange(of: writing.release) { _, release in
        if case .release(let shown) = cards.asked, shown != release { cards.asked = nil }
      }
      .onChange(of: writing.isClosed) { if writing.isClosed { Recorder.holdCurrent() } }
      .onChange(of: cards.first?.isDone) { _, isDone in
        if isDone == true { cards.first = nil }
      }
      .onChange(of: cards.opened?.isDone) { _, isDone in
        if isDone == true { cards.opened = nil }
      }
      .onChange(of: writing.waiting, initial: true) { _, waiting in
        before = waiting.count
        cards.keep(only: waiting)
        cards.reachGoal(of: writing)
      }
      .onChange(of: writing.goal) {
        guard writing.goal != nil else { return }

        cards.close()
        cards.reachGoal(of: writing)
      }
  }

  private var making: Animation? {
    if still { nil } else if writing.waiting.count < before { .change } else { .arrive }
  }
}
