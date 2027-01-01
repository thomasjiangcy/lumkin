import AppKit
import SwiftUI
import Testing

typealias ShownWindow = NSWindow

struct ShownScroll {
  let view: NSScrollView

  var offset: CGFloat {
    get { view.contentView.bounds.minY }
    nonmutating set {
      view.contentView.scroll(to: CGPoint(x: 0, y: newValue))
      view.reflectScrolledClipView(view.contentView)
    }
  }

  var shownOffset: CGFloat { offset }

  var contentHeight: CGFloat { view.documentView?.frame.height ?? 0 }

  var topInset: CGFloat { view.contentInsets.top }

  var room: CGFloat { view.contentView.bounds.height - topInset - view.contentInsets.bottom }

  func slide(to offset: CGFloat) {
    let distance = Int((self.offset - offset).rounded())

    Task {
      roll(view, by: 0, phase: .began)
      for step in 1...10 {
        roll(view, by: distance * step / 10 - distance * (step - 1) / 10, phase: .changed)
        try? await Task.sleep(for: .milliseconds(16))
      }
      roll(view, by: 0, phase: .ended)
    }
  }
}

func roll(_ view: NSView, by distance: Int, phase: CGScrollPhase) {
  let roll = CGEvent(
    scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(distance),
    wheel2: 0, wheel3: 0)
  roll?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
  roll?.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
  roll.flatMap(NSEvent.init(cgEvent:)).map(view.scrollWheel)
}

func shown(_ view: some View) throws -> NSWindow {
  let window = NSWindow(
    contentRect: CGRect(x: 0, y: 0, width: 480, height: 800), styleMask: [.titled],
    backing: .buffered, defer: false)
  let screen = NSHostingView(rootView: view)
  screen.sizingOptions = []
  window.isReleasedWhenClosed = false
  window.contentView = screen
  window.orderBack(nil)
  try showItsElements()
  return window
}

private func showItsElements() throws {
  let set = NSSelectorFromString("accessibilitySetValue:forAttribute:")

  try #require(NSApp.responds(to: set))
  NSApp.perform(set, with: true, with: "AXEnhancedUserInterface")
}

func drawn(_ size: CGSize) -> Data? {
  NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
  )?.representation(using: .png, properties: [:])
}

extension NSWindow {
  var scroll: ShownScroll? { all(NSScrollView.self).first.map(ShownScroll.init) }

  func all<Kind: NSView>(_ kind: Kind.Type) -> [Kind] {
    var views = [contentView].compactMap(\.self)
    var found: [Kind] = []
    while !views.isEmpty {
      let view = views.removeFirst()
      if let view = view as? Kind { found.append(view) }
      views += view.subviews
    }
    return found
  }

  func hide() { contentView = nil }

  func resize(to size: CGSize) { setContentSize(size) }

  func button(_ label: String) -> AnyObject? {
    element { $0.accessibilityRole?() == .button && $0.accessibilityLabel?() == label }
  }

  func canPress(_ label: String) -> Bool { button(label)?.isAccessibilityEnabled?() == true }

  var isShowingCard: Bool { button("Close") != nil }

  func says(_ words: String) -> Bool {
    let value = #selector(NSAccessibilityElement.accessibilityValue)

    return element {
      $0.accessibilityLabel?() == words
        || $0.responds(to: value)
          && $0.perform(value)?.takeUnretainedValue() as? String == words
    } != nil
  }

  func press(_ label: String) throws {
    _ = try #require(button(label), "\(label) shows").accessibilityPerformPress?()
  }

  func top(of label: String) throws -> CGFloat {
    let place = try #require(button(label), "\(label) shows").accessibilityFrame?()
    return frame.maxY - (try #require(place).maxY)
  }

  private func element(where matches: (AnyObject) -> Bool) -> AnyObject? {
    var elements: [AnyObject] = [attachedSheet ?? self]
    while !elements.isEmpty {
      let element = elements.removeFirst()
      if matches(element) { return element }
      elements += (element.accessibilityChildren?() ?? []).map { $0 as AnyObject }
    }
    return nil
  }
}

let thisSystem = "Mac"
