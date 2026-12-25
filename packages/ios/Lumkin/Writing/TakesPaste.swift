import SwiftUI
import UniformTypeIdentifiers

struct TakesPaste: ViewModifier {
  let writing: Writing

  func body(content: Content) -> some View {
    content.background { PasteTaker(writing: writing) }
  }
}

extension Writing {
  var room: Int { max(Attachments.most - attached.count, 0) }

  func attach(_ files: [PickedFile], of count: Int) {
    attaching.add(files)
    if count > files.count { attaching.say(Attachments.tooMany) }
  }
}

private struct PasteTaker: UIViewRepresentable {
  let writing: Writing

  func makeUIView(context: Context) -> TakerView { TakerView(writing: writing) }

  func updateUIView(_ view: TakerView, context: Context) { view.writing = writing }
}

private final class TakerView: UIView, UITextPasteDelegate {
  var writing: Writing
  private var files: [PickedFile] = []
  private var count = 0

  init(writing: Writing) {
    self.writing = writing
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    NotificationCenter.default.addObserver(
      self, selector: #selector(began), name: UITextView.textDidBeginEditingNotification,
      object: nil)
  }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }

  @objc private func began(_ note: Notification) {
    guard let field = note.object as? UITextView, let screen, field.screen === screen,
      field.convert(field.bounds, to: nil).intersects(convert(bounds, to: nil))
    else { return }

    field.pasteConfiguration = UIPasteConfiguration(
      acceptableTypeIdentifiers: [UTType.item.identifier])
    field.pasteDelegate = self
  }

  func textPasteConfigurationSupporting(
    _ field: any UITextPasteConfigurationSupporting, transform item: any UITextPasteItem
  ) {
    guard item.itemProvider.fileType != nil else { return item.setDefaultResult() }

    item.setNoResult()
    if count == 0 { Task { attach() } }
    count += 1
    if count <= writing.room, let file = PickedFile(dropped: item.itemProvider) {
      files.append(file)
    }
  }

  private func attach() {
    writing.attach(files, of: count)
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
