import SwiftUI

struct CloseButton: View {
  let close: () -> Void

  var body: some View {
    Button(action: close) { Icon(image: .X, size: 16).padding(.space4) }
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

  func fit(to height: CGFloat) {
    self.height = height
    Task { resize() }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    Task { resize() }
  }

  private func resize() {
    guard let window, let parent = window.sheetParent else { return }

    let height = min(height, parent.contentLayoutRect.height - .space32)
    guard window.frame.height != height else { return }

    var frame = window.frame
    frame.origin.y += frame.height - height
    frame.size.height = height
    window.setFrame(frame, display: true)
  }
}
