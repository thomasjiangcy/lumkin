import SwiftUI

struct EmptiesClosedSheets: NSViewRepresentable {
  func makeNSView(context: Context) -> Emptier { Emptier() }

  func updateNSView(_ view: Emptier, context: Context) {}

  final class Emptier: NSView {
    private var hasOpened = false

    init() {
      super.init(frame: .zero)
      let center = NotificationCenter.default
      center.addObserver(
        self, selector: #selector(begins), name: NSWindow.willBeginSheetNotification, object: nil)
      center.addObserver(
        self, selector: #selector(ended), name: NSWindow.didEndSheetNotification, object: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    @objc private func begins() {
      Task { [weak self] in
        if self?.window?.sheetParent != nil { self?.hasOpened = true }
      }
    }

    @objc private func ended() {
      Task { [weak self] in
        guard let self, hasOpened, let window, window.sheetParent == nil else { return }

        window.contentViewController = nil
        window.contentView = nil
      }
    }
  }
}
