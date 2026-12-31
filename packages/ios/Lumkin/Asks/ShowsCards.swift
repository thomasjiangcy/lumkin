import SwiftUI

struct ShowsCards: ViewModifier {
  let writing: Writing
  @Bindable var cards: ShownCards

  func body(content: Content) -> some View {
    content
      .sheet(item: $cards.opened) { OpenedCard(page: $0, close: cards.close) }
      .sheet(item: $cards.asked) { AskedCard(question: $0, writing: writing, cards: cards) }
      .onChange(of: cards.isOpen) { if cards.isOpen { Recorder.holdCurrent() } }
      .modifier(FollowsCards(writing: writing, cards: cards))
  }
}
