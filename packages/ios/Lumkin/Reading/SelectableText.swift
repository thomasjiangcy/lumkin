import SwiftUI

struct SelectableText: UIViewRepresentable {
  enum Words: Equatable {
    case plain(String)
    case said(String)
  }

  let words: Words
  let color: Color
  var was: CGSize?

  @ScaledMetric(relativeTo: .body) private var indent = 20

  func makeCoordinator() -> Shown { Shown() }

  func makeUIView(context: Context) -> SelectingView {
    let view = SelectingView()
    view.isEditable = false
    view.isScrollEnabled = false
    view.backgroundColor = nil
    view.tintColor = UIColor(color)
    view.textContainer.lineFragmentPadding = 0
    view.linkTextAttributes = [
      .foregroundColor: UIColor(color), .underlineStyle: NSUnderlineStyle.single.rawValue,
    ]
    return view
  }

  func updateUIView(_ view: SelectingView, context: Context) {
    let shown = context.coordinator
    let size = context.environment.dynamicTypeSize
    guard shown.words != words || shown.size != size else { return }

    let fonts = context.environment.fontResolutionContext
    let written = WrittenText(color: UIColor(color), indent: indent, width: was?.width) {
      $0.resolve(in: fonts).ctFont as UIFont
    }
    let body = written.resolved(.lumkinBody)
    let extra = body.pointSize * .leadingMessage - body.lineHeight
    let above = extra * -body.descender / body.lineHeight
    let (text, edges) =
      switch words {
      case .plain(let text): (written.write(text), written.edges(of: []))
      case .said(let text):
        (written.write(blocks(in: text)), written.edges(of: blocks(in: text)))
      }
    view.textContainerInset = UIEdgeInsets(
      top: above + edges.top, left: 0, bottom: extra - above + edges.bottom, right: 0)
    let selected = view.selectedRange
    view.attributedText = text
    if shown.words == words { view.selectedRange = selected }
    shown.words = words
    shown.size = size
  }

  private func blocks(in text: String) -> [MarkdownBlock] { MarkdownBlock.blocks(in: text) }

  func sizeThatFits(
    _ proposal: ProposedViewSize, uiView view: SelectingView, context: Context
  ) -> CGSize? {
    let room = proposal.width ?? .greatestFiniteMagnitude
    let width = was.map { min($0.width, room) } ?? room
    let size = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    return CGSize(width: was == nil ? min(size.width, width) : width, height: size.height)
  }

  final class Shown {
    var words: Words?
    var size: DynamicTypeSize?
  }
}

final class SelectingView: UITextView {
  var wordsToCopy: String? {
    selectedTextRange.flatMap(text(in:))?.replacing(WrittenText.wideGap, with: "\t")
  }

  override func copy(_ sender: Any?) {
    UIPasteboard.general.string = wordsToCopy
  }
}
