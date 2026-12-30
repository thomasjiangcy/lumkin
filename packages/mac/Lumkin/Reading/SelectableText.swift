import SwiftUI

struct SelectableText: NSViewRepresentable {
  enum Words: Equatable {
    case plain(String)
    case said([MarkdownBlock])
  }

  let words: Words
  let color: Color

  @ScaledMetric(relativeTo: .body) private var indent = 20

  func makeNSView(context: Context) -> SelectingView {
    let view = SelectingView(usingTextLayoutManager: true)
    view.isEditable = false
    view.isRichText = true
    view.drawsBackground = false
    view.isVerticallyResizable = false
    view.textContainer?.lineFragmentPadding = 0
    view.textContainerInset = .zero
    view.linkTextAttributes = [
      .foregroundColor: NSColor(color), .underlineStyle: NSUnderlineStyle.single.rawValue,
      .cursor: NSCursor.pointingHand,
    ]
    if color == .onAccent { view.selectedTextAttributes = [.backgroundColor: NSColor(.accent2)] }
    view.setAccessibilityRole(.staticText)
    return view
  }

  func updateNSView(_ view: SelectingView, context: Context) {
    view.menuOptions = context.environment.messageMenu.options
    view.openLink = context.environment.openURL
    let size = context.environment.dynamicTypeSize
    guard view.shown?.words != words || view.shown?.size != size else { return }

    let fonts = context.environment.fontResolutionContext
    let written = WrittenText(color: NSColor(color), indent: indent, width: nil) {
      $0.resolve(in: fonts).ctFont as NSFont
    }
    let body = written.resolved(.lumkinBody)
    let extra = body.pointSize * .leadingMessage - body.lineHeight
    let selected = view.shown?.words == words ? view.selectedRange() : NSRange()
    let text =
      switch words {
      case .plain(let text): written.write(text)
      case .said(let blocks): written.write(blocks)
      }

    view.room = (above: extra * -body.descender / body.lineHeight, extra: extra)
    view.textStorage?.setAttributedString(text)
    view.setSelectedRange(selected)
    view.shown = (words, size)
  }

  func sizeThatFits(
    _ proposal: ProposedViewSize, nsView view: SelectingView, context: Context
  ) -> CGSize? { view.size(within: proposal.width ?? .greatestFiniteMagnitude) }
}

final class SelectingView: NSTextView {
  var menuOptions: [MessageMenu.Option] = []
  var openLink: OpenURLAction?
  var room = (above: CGFloat.zero, extra: CGFloat.zero)
  var shown: (words: SelectableText.Words, size: DynamicTypeSize)? {
    didSet { sizes = [:] }
  }
  private var sizes: [CGFloat: CGSize] = [:]

  override var textContainerOrigin: NSPoint { NSPoint(x: 0, y: room.above) }

  func size(within width: CGFloat) -> CGSize {
    let width = max(width, 1)
    if let known = sizes[width] { return known }
    guard let layout = textLayoutManager, let container = textContainer else { return .zero }

    let before = container.size
    container.size = CGSize(width: min(width, 1e6), height: 0)
    layout.ensureLayout(for: layout.documentRange)
    let used = layout.usageBoundsForTextContainer
    container.size = before
    let size = CGSize(
      width: min(used.maxX.rounded(.up), width), height: (used.maxY + room.extra).rounded(.up))
    sizes[width] = size
    return size
  }

  override func resignFirstResponder() -> Bool {
    setSelectedRange(NSRange())
    return super.resignFirstResponder()
  }

  override func clicked(onLink link: Any, at index: Int) {
    if let link = link as? URL { openLink?(link) }
  }

  override func menu(for event: NSEvent) -> NSMenu? {
    let menu = super.menu(for: event) ?? NSMenu()
    if !menuOptions.isEmpty { menu.insertItem(.separator(), at: 0) }
    for (index, option) in menuOptions.enumerated() {
      let item = NSMenuItem(title: option.words, action: #selector(press), keyEquivalent: "")
      item.target = self
      item.tag = index
      menu.insertItem(item, at: index)
    }
    return menu
  }

  @objc private func press(_ item: NSMenuItem) {
    if menuOptions.indices.contains(item.tag) { menuOptions[item.tag].act() }
  }
}
