import SwiftUI

typealias TypingFocus = Binding<Bool>

struct MessageField: View {
  @Binding var text: String
  let label: String
  let typed: Typed
  let betweenLines: CGFloat
  let isTyping: TypingFocus
  let submit: () -> Void

  var body: some View {
    TypingField(
      text: $text, isTyping: isTyping, label: label, typed: typed, betweenLines: betweenLines,
      submit: submit
    )
    .background(alignment: .topLeading) {
      if text.isEmpty {
        Text(label).foregroundStyle(Color.placeholder).lineLimit(1).accessibilityHidden(true)
      }
    }
  }
}

private struct TypingField: NSViewRepresentable {
  @Binding var text: String
  @Binding var isTyping: Bool
  let label: String
  let typed: Typed
  let betweenLines: CGFloat
  let submit: () -> Void
  var font: Font = .lumkinBody

  func makeNSView(context: Context) -> TypingScroll {
    let scroll = TypingScroll()
    scroll.field.delegate = context.coordinator
    return scroll
  }

  func updateNSView(_ scroll: TypingScroll, context: Context) {
    let field = scroll.field

    context.coordinator.shown = self
    field.submit = submit
    field.attach = { typed.attach(Array($0.prefix(typed.room)), of: $0.count) }
    field.focusChanged = { if isTyping != $0 { isTyping = $0 } }
    field.setAccessibilityLabel(label)
    field.write(
      in: font.resolve(in: context.environment.fontResolutionContext).ctFont as NSFont,
      spacing: betweenLines)
    if field.string != text { field.replace(with: text) }
    if isTyping && !context.coordinator.wasTyping { field.startTyping() }
    context.coordinator.wasTyping = isTyping
  }

  func sizeThatFits(
    _ proposal: ProposedViewSize, nsView scroll: TypingScroll, context: Context
  ) -> CGSize? {
    let width = proposal.width ?? 0
    return CGSize(width: width, height: scroll.field.height(within: width, lines: 7))
  }

  func makeCoordinator() -> Coordinator { Coordinator(shown: self) }

  final class Coordinator: NSObject, NSTextViewDelegate {
    var shown: TypingField
    var wasTyping = false

    init(shown: TypingField) { self.shown = shown }

    func textDidChange(_ note: Notification) {
      guard let field = note.object as? NSTextView else { return }

      shown.text = field.string
    }
  }
}

final class TypingScroll: NSScrollView {
  let field = TypingView()

  init() {
    super.init(frame: .zero)
    drawsBackground = false
    hasVerticalScroller = true
    autohidesScrollers = true
    scrollerStyle = .overlay
    verticalScrollElasticity = .none
    documentView = field
  }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }
}

final class TypingView: NSTextView {
  var submit: () -> Void = {}
  var attach: ([PickedFile]) -> Void = { _ in }
  var focusChanged: (Bool) -> Void = { _ in }
  private var addsLine = false
  private var startsTyping = false

  convenience init() {
    self.init(usingTextLayoutManager: true)
    isRichText = false
    importsGraphics = false
    allowsUndo = true
    drawsBackground = false
    isVerticallyResizable = true
    autoresizingMask = [.width]
    textContainerInset = .zero
    textContainer?.lineFragmentPadding = 0
    textContainer?.widthTracksTextView = true
    textColor = NSColor(.ink)
    insertionPointColor = NSColor(.warm)
  }

  func write(in font: NSFont, spacing: CGFloat) {
    guard self.font != font || defaultParagraphStyle?.lineSpacing != spacing else { return }

    let lines = NSMutableParagraphStyle()
    lines.lineSpacing = spacing
    defaultParagraphStyle = lines
    self.font = font
    typingAttributes = [.font: font, .paragraphStyle: lines, .foregroundColor: NSColor(.ink)]
    restyle()
  }

  func replace(with text: String) {
    string = text
    restyle()
    setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
    undoManager?.removeAllActions(withTarget: self)
    textStorage.map { undoManager?.removeAllActions(withTarget: $0) }
  }

  func height(within width: CGFloat, lines: CGFloat) -> CGFloat {
    guard let layout = textLayoutManager, let container = textContainer, let font else { return 0 }

    let before = container.size
    container.size = CGSize(width: max(width, 1), height: 0)
    layout.ensureLayout(for: layout.documentRange)
    let used = layout.usageBoundsForTextContainer.height
    container.size = before
    let spacing = defaultParagraphStyle?.lineSpacing ?? 0
    let most = lines * font.lineHeight.rounded(.up) + (lines - 1) * spacing

    return min(max(used, font.lineHeight), most).rounded(.up)
  }

  func startTyping() {
    if let window, window.firstResponder === self { return }

    startsTyping = true
    Task {
      guard startsTyping, let window else { return }

      startsTyping = false
      window.makeFirstResponder(self)
    }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if startsTyping { startTyping() }
  }

  override func becomeFirstResponder() -> Bool {
    let accepted = super.becomeFirstResponder()
    if accepted { focusChanged(true) }
    return accepted
  }

  override func resignFirstResponder() -> Bool {
    let accepted = super.resignFirstResponder()
    if accepted { focusChanged(false) }
    return accepted
  }

  override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [.string] }

  override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
    item.action == #selector(paste) && NSPasteboard.general.hasFiles
      || super.validateUserInterfaceItem(item)
  }

  override func paste(_ sender: Any?) {
    if !take(NSPasteboard.general) { super.paste(sender) }
  }

  override func performDragOperation(_ dragged: any NSDraggingInfo) -> Bool {
    take(dragged.draggingPasteboard) || super.performDragOperation(dragged)
  }

  func take(_ clipboard: NSPasteboard) -> Bool {
    let files = clipboard.files
    if !files.isEmpty { attach(files) }
    return !files.isEmpty
  }

  override func keyDown(with event: NSEvent) {
    addsLine = event.modifierFlags.contains(.shift)
    super.keyDown(with: event)
  }

  override func insertNewline(_ sender: Any?) {
    if addsLine { super.insertNewline(sender) } else if !hasMarkedText() { submit() }
  }

  private func restyle() {
    textStorage?.setAttributes(
      typingAttributes, range: NSRange(location: 0, length: (string as NSString).length))
  }
}
