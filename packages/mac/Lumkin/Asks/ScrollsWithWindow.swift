import AppKit
import SwiftUI

struct ScrollsWithWindow: ViewModifier {
  func body(content: Content) -> some View { content.overlay { TakesScrolling() } }
}

private struct TakesScrolling: NSViewRepresentable {
  func makeNSView(context: Context) -> ScrollingView { ScrollingView() }

  func updateNSView(_ view: ScrollingView, context: Context) {}
}

final class ScrollingView: NSView {
  override func hitTest(_ point: NSPoint) -> NSView? { taker(of: NSApp.currentEvent?.type) }

  override func isAccessibilityElement() -> Bool { false }

  func taker(of event: NSEvent.EventType?) -> NSView? { event == .scrollWheel ? self : nil }
}
