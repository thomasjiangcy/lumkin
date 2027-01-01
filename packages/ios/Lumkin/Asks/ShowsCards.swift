import SwiftUI

struct ShowsCards: ViewModifier {
  let writing: Writing
  @Bindable var cards: ShownCards

  func body(content: Content) -> some View {
    content
      .sheet(item: $cards.opened, onDismiss: cards.showLive) {
        OpenedCard(page: $0, close: cards.close)
      }
      .onChange(of: cards.opened?.link) { cards.leaveForLive() }
      .fullScreenCover(item: $cards.live) { LiveSheet(page: $0) }
      .sheet(item: $cards.asked) { AskedCard(question: $0, writing: writing, cards: cards) }
      .onChange(of: cards.isOpen || cards.live != nil) { _, isCovered in
        if isCovered { Recorder.holdCurrent() }
      }
      .modifier(FollowsCards(writing: writing, cards: cards))
  }
}
