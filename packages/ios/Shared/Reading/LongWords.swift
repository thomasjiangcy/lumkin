import SwiftUI

struct LongWords: View {
  let text: String
  var folds: (over: CGFloat, to: CGFloat) = (over: 13, to: 10)
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @ScaledMetric(relativeTo: .body) private var line = 16 * CGFloat.leadingMessage
  @State private var unfolded = false

  var body: some View {
    UpTo(height: line * (folds.over + 0.5)) {
      ViewThatFits(in: .vertical) {
        words
        VStack(alignment: .leading, spacing: .space4) {
          words
            .modifier(Folded(height: line * folds.to, isOpen: unfolded))
            .accessibilityHidden(true)
            .overlay {
              Rectangle().fill(.opacity(0)).accessibilityElement().accessibilityLabel(text)
                .accessibilityAddTraits(.isStaticText)
                .allowsHitTesting(false)
            }
          ShowAll(isOpen: unfolded) { toggle(unfolded) { unfolded.toggle() } }
        }
        .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private var words: some View { PlainWords(text: text) }
}
