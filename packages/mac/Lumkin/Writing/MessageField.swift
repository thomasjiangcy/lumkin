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
    field.attach = { typed.attach(Array($0.prefix(typed.room)), of: $0.count) }
    field.submit = { [weak field] in
      submit()
      if let field, field.string != text { field.replace(with: text) }
    }
    field.focusChanged = {
      if isTyping != $0 { isTyping = $0 }
      if $0 { typed.started() }
    }
    field.setAccessibilityLabel(label)
    field.write(
      in: font.resolve(in: context.environment.fontResolutionContext).ctFont as NSFont,
      spacing: betweenLines)
    if field.string != text { field.replace(with: text) }
    if isTyping != context.coordinator.wasTyping {
      if isTyping { field.startTyping() } else { field.stopTyping() }
    }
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
    private let undos = UndoManager()

    init(shown: TypingField) { self.shown = shown }

    func textDidChange(_ note: Notification) {
      guard let field = note.object as? NSTextView else { return }

      shown.text = field.string
    }

    func undoManager(for view: NSTextView) -> UndoManager? { undos }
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

  override func setFrameSize(_ size: NSSize) {
    super.setFrameSize(size)
    field.scrollRangeToVisible(field.selectedRange())
  }
}

final class TypingView: NSTextView {
  var submit: () -> Void = {}
  var attach: ([PickedFile]) -> Void = { _ in }
  var focusChanged: (Bool) -> Void = { _ in }
  private var addsLine = false
  private var startsTyping = false
  private var wasStopped = false
  private var body: NSFont?
  private var spacing: CGFloat = 0
  private var measured: (width: CGFloat, height: CGFloat)?
  private var typedAt = ContinuousClock.now - .seconds(60)

  convenience init() {
    self.init(usingTextLayoutManager: true)
    isRichText = false
    importsGraphics = false
    inlinePredictionType = .no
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
    guard body != font || self.spacing != spacing else { return }

    let lines = NSMutableParagraphStyle()
    lines.lineSpacing = spacing
    defaultParagraphStyle = lines
    body = font
    self.spacing = spacing
    typingAttributes = [.font: font, .paragraphStyle: lines, .foregroundColor: NSColor(.ink)]
    restyle()
  }

  func replace(with text: String) {
    let told = delegate
    delegate = nil
    inputContext?.discardMarkedText()
    unmarkText()
    breakUndoCoalescing()
    string = text
    restyle()
    delegate = told
    setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
    if let layout = textLayoutManager { layout.ensureLayout(for: layout.documentRange) }
    sizeToFit()
    scrollToEndOfDocument(nil)
    undoManager?.removeAllActions()
  }

  func height(within width: CGFloat, lines: CGFloat) -> CGFloat {
    guard let line = body?.lineHeight.rounded(.up) else { return 0 }
    guard width > line, width.isFinite else { return line }
    if let measured, measured.width == width { return measured.height }
    guard let layout = textLayoutManager, let container = textContainer else { return line }

    let before = container.size
    if before.width != width { container.size = CGSize(width: width, height: 0) }
    layout.ensureLayout(for: layout.documentRange)
    let used = layout.usageBoundsForTextContainer.height
    if before.width != width { container.size = before }

    let height = min(max(used, line), lines * line + (lines - 1) * spacing).rounded(.up)
    measured = (width, height)
    return height
  }

  func startTyping() {
    if let window, window.firstResponder === self { return }

    startsTyping = true
    Task {
      guard startsTyping, let window else { return }

      startsTyping = false
      if let other = window.firstResponder as? TypingView, wasStopped || other.isInUse {
        focusChanged(false)
      } else {
        window.makeFirstResponder(self)
      }
      wasStopped = false
    }
  }

  func stopTyping() {
    startsTyping = false
    wasStopped = window?.firstResponder === self
    Task { if window?.firstResponder === self { window?.makeFirstResponder(nil) } }
  }

  private var isInUse: Bool { typedAt.duration(to: .now) < .seconds(1) }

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
    item.action == #selector(paste) && NSPasteboard.general.mayHaveFiles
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
    typedAt = .now
    addsLine = event.modifierFlags.contains(.shift)
    super.keyDown(with: event)
  }

  override func insertNewline(_ sender: Any?) {
    if addsLine { super.insertNewline(sender) } else if !hasMarkedText() { submit() }
  }

  override func insertLineBreak(_ sender: Any?) { insertNewlineIgnoringFieldEditor(sender) }

  override func insertTab(_ sender: Any?) { window?.selectNextKeyView(self) }

  override func insertBacktab(_ sender: Any?) { window?.selectPreviousKeyView(self) }

  override func setMarkedText(
    _ string: Any, selectedRange: NSRange, replacementRange: NSRange
  ) {
    super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
    didChangeText()
  }

  override func didChangeText() {
    measured = nil
    super.didChangeText()
  }

  private func restyle() {
    measured = nil
    textStorage?.setAttributes(
      typingAttributes, range: NSRange(location: 0, length: (string as NSString).length))
  }
}
