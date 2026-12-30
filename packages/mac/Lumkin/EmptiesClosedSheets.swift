import SwiftUI

struct EmptiesClosedSheets: NSViewRepresentable {
  func makeNSView(context: Context) -> Emptier { Emptier() }

  func updateNSView(_ view: Emptier, context: Context) {}

  final class Emptier: NSView {
    private var hasOpened = false

    init() {
      super.init(frame: .zero)
      for change in [NSWindow.willBeginSheetNotification, NSWindow.didResizeNotification] {
        NotificationCenter.default.addObserver(
          self, selector: #selector(changed), name: change, object: nil)
      }
      NotificationCenter.default.addObserver(
        self, selector: #selector(ended), name: NSWindow.didEndSheetNotification, object: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func layout() {
      super.layout()
      notice()
    }

    @objc private func changed() { Task { [weak self] in self?.notice() } }

    private func notice() {
      if window?.sheetParent != nil { hasOpened = true }
    }

    @objc private func ended() {
      notice()
      Task { [weak self] in
        guard let self, hasOpened, let window, window.sheetParent == nil else { return }

        window.contentViewController = nil
        window.contentView = nil
      }
    }
  }
}
