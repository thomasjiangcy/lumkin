import SwiftUI

struct CloseButton: View {
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    Button {
      dismiss()
    } label: {
      Icon(image: .X, size: 16).padding(.space4)
    }
    .buttonStyle(.glass)
    .buttonBorderShape(.circle)
    .keyboardShortcut(.cancelAction)
    .accessibilityLabel(.Words.buttonsClose)
    .help(Text(.Words.buttonsClose))
  }
}

struct SizedSheet: ViewModifier {
  let height: CGFloat

  func body(content: Content) -> some View {
    content
      .frame(width: 440)
      .frame(minHeight: 0, idealHeight: height, maxHeight: .infinity)
      .background { FitsWindow(height: height) }
      .background { EmptiesClosedSheets() }
      .presentationBackground(.surface)
      .tint(.ink)
  }
}

private struct FitsWindow: NSViewRepresentable {
  let height: CGFloat

  func makeNSView(context: Context) -> FittingView { FittingView() }

  func updateNSView(_ view: FittingView, context: Context) { view.fit(to: height) }
}

private final class FittingView: NSView {
  private var height: CGFloat = 0

  init() {
    super.init(frame: .zero)
    for change in [NSWindow.willBeginSheetNotification, NSWindow.didResizeNotification] {
      NotificationCenter.default.addObserver(
        self, selector: #selector(resizeSoon), name: change, object: nil)
    }
  }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }

  func fit(to height: CGFloat) {
    self.height = height
    resizeSoon()
  }

  @objc private func resizeSoon() { Task { [weak self] in self?.resize() } }

  private func resize() {
    guard let window, let parent = window.sheetParent else { return }

    let room = parent.convertToScreen(parent.contentLayoutRect).insetBy(dx: 0, dy: .space16)
    var frame = window.frame
    frame.size.height = min(height, room.height)
    frame.origin.y = min(
      max(window.frame.maxY - frame.height, room.minY), room.maxY - frame.height)
    if window.frame != frame { window.setFrame(frame, display: true) }
  }
}
