import SwiftUI
import UniformTypeIdentifiers

struct TakesPaste: ViewModifier {
  let typed: Typed

  func body(content: Content) -> some View {
    content.background { PasteTaker(typed: typed) }
  }
}

private struct PasteTaker: UIViewRepresentable {
  let typed: Typed

  func makeUIView(context: Context) -> TakerView { TakerView(typed: typed) }

  func updateUIView(_ view: TakerView, context: Context) { view.typed = typed }
}

private final class TakerView: UIView, UITextPasteDelegate {
  var typed: Typed
  private weak var field: UITextView?
  private var files: [PickedFile] = []
  private var count = 0

  init(typed: Typed) {
    self.typed = typed
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    NotificationCenter.default.addObserver(
      self, selector: #selector(began), name: UITextView.textDidBeginEditingNotification,
      object: nil)
    for change in [UIApplication.didBecomeActiveNotification, UIPasteboard.changedNotification] {
      NotificationCenter.default.addObserver(
        self, selector: #selector(offerPaste), name: change, object: nil)
    }
  }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }

  @objc private func began(_ note: Notification) {
    guard let field = note.object as? UITextView, let screen, field.screen === screen,
      field.convert(field.bounds, to: nil).intersects(convert(bounds, to: nil))
    else { return }

    field.pasteConfiguration = UIPasteConfiguration(
      acceptableTypeIdentifiers: [UTType.item.identifier])
    field.pasteDelegate = self
    field.supportsAdaptiveImageGlyph = false
    self.field = field
    offerPaste()
  }

  @objc private func offerPaste() {
    let clipboard = UIPasteboard.general
    field?.allowsEditingTextAttributes = clipboard.hasImages && !clipboard.hasStrings
  }

  func textPasteConfigurationSupporting(
    _ field: any UITextPasteConfigurationSupporting, transform item: any UITextPasteItem
  ) {
    guard item.itemProvider.fileType != nil else { return pasteWords(of: item) }

    item.setNoResult()
    if count == 0 { Task { attach() } }
    count += 1
    if count <= typed.room, let file = PickedFile(dropped: item.itemProvider) {
      files.append(file)
    }
  }

  private func pasteWords(of item: any UITextPasteItem) {
    guard field?.allowsEditingTextAttributes == true else { return item.setDefaultResult() }

    _ = item.itemProvider.loadObject(ofClass: String.self) { words, _ in
      Task { @MainActor in
        if let words { item.setResult(string: words) } else { item.setNoResult() }
      }
    }
  }

  private func attach() {
    typed.attach(files, of: count)
    files = []
    count = 0
  }
}

extension UIView {
  fileprivate var screen: UIViewController? {
    sequence(first: self as UIResponder, next: \.next).lazy
      .compactMap { $0 as? UIViewController }.first
  }
}
