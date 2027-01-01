import SwiftUI

nonisolated struct Balanced: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    subviews[0].sizeThatFits(balanced(proposal.width, subviews[0]))
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(at: bounds.origin, proposal: balanced(proposal.width, subviews[0]))
  }

  private func balanced(_ width: CGFloat?, _ words: LayoutSubview) -> ProposedViewSize {
    guard let width, width.isFinite else { return ProposedViewSize(width: width, height: nil) }

    let height = words.sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    var (tooNarrow, fits) = (width / 2, width)

    while fits - tooNarrow > 1 {
      let middle = (tooNarrow + fits) / 2
      let isTaller =
        words.sizeThatFits(ProposedViewSize(width: middle, height: nil)).height > height + 1
      if isTaller { tooNarrow = middle } else { fits = middle }
    }
    return ProposedViewSize(width: fits, height: nil)
  }
}
