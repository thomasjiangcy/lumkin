import SwiftUI

struct LongWords: View {
  let text: String
  var folds: (over: CGFloat, to: CGFloat) = (over: 13, to: 10)
  var isSelecting = false
  var press: CGPoint?
  var selected: () -> Void = {}
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @ScaledMetric(relativeTo: .body) private var line = 16 * CGFloat.leadingMessage
  @State private var unfolded = false

  var body: some View {
    UpTo(height: line * (folds.over + 0.5)) {
      ViewThatFits(in: .vertical) {
        words
        VStack(alignment: .leading, spacing: .space4) {
          words
            .fixedSize(horizontal: false, vertical: true)
            .frame(height: unfolded ? nil : line * folds.to, alignment: .top)
            .clipped()
            .mask { fade }
            .accessibilityHidden(!isSelecting)
            .overlay {
              if !isSelecting {
                Rectangle().fill(.opacity(0)).accessibilityElement().accessibilityLabel(text)
                  .accessibilityAddTraits(.isStaticText)
              }
            }
          showAll
        }
        .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  @ViewBuilder private var words: some View {
    if isSelecting {
      SelectableText(words: .plain(text), color: .onAccent, press: press, done: selected)
    } else {
      Words(text: text)
    }
  }

  private var fade: some View {
    VStack(spacing: 0) {
      Rectangle()
      LinearGradient(
        colors: [.ink, .ink.opacity(unfolded ? 1 : 0)], startPoint: .top, endPoint: .bottom
      )
      .frame(height: line * folds.to / 5)
    }
  }

  private var showAll: some View {
    Button {
      if isSelecting { selected() }
      toggle(unfolded) { unfolded.toggle() }
    } label: {
      HStack(spacing: .space4) {
        Text(unfolded ? .Words.buttonsShowLess : .Words.buttonsShowAll)
        Icon(image: .chevronRight, size: 14).rotationEffect(.degrees(unfolded ? -90 : 90))
      }
      .font(.lumkinSmall)
      .fontWeight(.medium)
      .frame(minHeight: 28)
      .contentShape(.rect.inset(by: -.space8))
    }
    .buttonStyle(.quietPress)
    .onChange(of: isSelecting, initial: true) {
      if isSelecting && !unfolded { toggle(false) { unfolded = true } }
    }
  }
}

private struct Words: View {
  let text: String

  var body: some View {
    Text(verbatim: text)
      .font(.lumkinBody)
      .lineHeight(.multiple(factor: .leadingMessage))
  }
}

private struct UpTo: Layout {
  let height: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: height))
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(
      at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: height))
  }
}
