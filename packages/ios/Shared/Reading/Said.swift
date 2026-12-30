import SwiftUI

struct Said: View {
  let text: String
  var font: Font = .lumkinBody

  var body: some View {
    let blocks = MarkdownBlock.blocks(in: text)

    VStack(alignment: .leading, spacing: .space8) {
      ForEach(blocks.indices, id: \.self) { SaidBlock(block: blocks[$0]) }
    }
    .font(font)
  }
}

private struct SaidBlock: View {
  let block: MarkdownBlock

  var body: some View {
    switch block {
    case .words(let words):
      Prose(words: words)
    case .heading(let words):
      Prose(words: words).fontWeight(.semibold).accessibilityAddTraits(.isHeader)
    case .list(let lines):
      VStack(alignment: .leading, spacing: .space4) {
        ForEach(lines.indices, id: \.self) { ListLine(line: lines[$0]) }
      }
    case .quote(let words):
      Prose(words: words)
        .padding(.leading, .space12)
        .overlay(alignment: .leading) { Rectangle().fill(.line).frame(width: 1) }
    case .code(let code):
      ScrollView(.horizontal) {
        Text(verbatim: code)
          .font(.lumkinSmall)
          .monospaced()
          .lineHeight(.multiple(factor: .leadingText))
          .textSelection(.enabled)
          .padding(.space12)
      }
      .scrollIndicators(.hidden)
      .background(.bg, in: .rect(cornerRadius: .cornerControl))
    case .table(let rows):
      ScrollView(.horizontal) { Table(rows: rows) }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    case .rule:
      Rectangle().fill(.line).frame(height: 1)
    }
  }
}

private struct Prose: View {
  let words: AttributedString

  var body: some View {
    Text(shown)
      .lineHeight(.multiple(factor: .leadingMessage))
  }

  private var shown: AttributedString {
    var shown = words

    for run in words.runs where run.inlinePresentationIntent?.contains(.code) == true {
      shown[run.range].backgroundColor = .bg
    }
    return shown
  }
}

private struct ListLine: View {
  let line: MarkdownBlock.Line

  @ScaledMetric(relativeTo: .body) private var indent = 20

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      Text(line.marker ?? "")
        .monospacedDigit()
        .foregroundStyle(.ink2)
        .fixedSize()
        .padding(.trailing, .space8)
        .frame(minWidth: indent, alignment: .trailing)
        .accessibilityHidden(line.marker == "•")
      Prose(words: line.words)
    }
    .padding(.leading, CGFloat(line.depth) * indent)
    .accessibilityElement(children: .combine)
  }
}

nonisolated private struct NoWiderThan: Layout {
  let width: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let whole = subviews[0].sizeThatFits(.unspecified)
    return whole.width <= width
      ? whole : subviews[0].sizeThatFits(ProposedViewSize(width: width, height: nil))
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

private struct Table: View {
  let rows: [[AttributedString]]

  @ScaledMetric(relativeTo: .body) private var widest = 112

  var body: some View {
    Grid(alignment: .topLeading, horizontalSpacing: .space16, verticalSpacing: .space8) {
      ForEach(rows.indices, id: \.self) { row in
        if row > 0 { Rectangle().fill(.line).frame(height: 1).gridCellUnsizedAxes(.horizontal) }
        GridRow {
          ForEach(rows[row].indices, id: \.self) { column in
            NoWiderThan(width: widest) {
              Prose(words: rows[row][column]).fontWeight(row == 0 ? .semibold : .regular)
            }
          }
        }
      }
    }
  }
}
