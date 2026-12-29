import SwiftUI

struct ShowAll: View {
  let isOpen: Bool
  let toggle: () -> Void

  var body: some View {
    Button(action: toggle) {
      HStack(spacing: .space4) {
        Text(isOpen ? .Words.buttonsShowLess : .Words.buttonsShowAll)
        Icon(image: .chevronRight, size: 14).rotationEffect(.degrees(isOpen ? -90 : 90))
      }
      .font(.lumkinSmall)
      .fontWeight(.medium)
      .frame(minHeight: 28)
      .contentShape(.rect.inset(by: -.space8))
    }
    .buttonStyle(.quietPress)
  }
}

struct Folded: ViewModifier {
  let height: CGFloat
  let isOpen: Bool

  func body(content: Content) -> some View {
    content
      .fixedSize(horizontal: false, vertical: true)
      .frame(height: isOpen ? nil : height, alignment: .top)
      .clipped()
      .mask {
        VStack(spacing: 0) {
          Rectangle()
          LinearGradient(
            colors: [.ink, .ink.opacity(isOpen ? 1 : 0)], startPoint: .top, endPoint: .bottom
          )
          .frame(height: height / 5)
        }
      }
  }
}

struct UpTo: Layout {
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
