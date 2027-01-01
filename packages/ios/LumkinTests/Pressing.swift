import SwiftUI
import Testing

func shown(_ view: some View) throws -> UIWindow {
  let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
  let window = UIWindow(windowScene: scene)
  window.rootViewController = UIHostingController(rootView: view)
  window.makeKeyAndVisible()
  return window
}

typealias ShownWindow = UIWindow

struct ShownScroll {
  let view: UIScrollView

  var offset: CGFloat {
    get { view.contentOffset.y }
    nonmutating set { view.contentOffset.y = newValue }
  }

  var shownOffset: CGFloat { view.layer.presentation()?.bounds.minY ?? offset }

  var contentHeight: CGFloat { view.contentSize.height }

  var topInset: CGFloat { view.adjustedContentInset.top }

  var room: CGFloat { view.bounds.height - topInset - view.adjustedContentInset.bottom }

  func slide(to offset: CGFloat) {
    view.setContentOffset(CGPoint(x: 0, y: offset), animated: true)
  }
}

func drawn(_ size: CGSize) -> Data? {
  UIGraphicsImageRenderer(size: size).pngData { $0.fill(CGRect(origin: .zero, size: size)) }
}

extension UIWindow {
  var scroll: ShownScroll? {
    var views: [UIView] = [self]
    while let view = views.popLast() {
      if let scroll = view as? UIScrollView { return ShownScroll(view: scroll) }
      views += view.subviews
    }
    return nil
  }

  func hide() { isHidden = true }

  func resize(to size: CGSize) { frame.size = size }

  func top(of label: String) throws -> CGFloat {
    try #require(button(label)).accessibilityFrame.minY
  }

  var isShowingSheet: Bool {
    rootViewController?.presentedViewController.map { !$0.isBeingDismissed } ?? false
  }

  func button(_ label: String) -> NSObject? {
    element { $0.accessibilityLabel == label && $0.accessibilityTraits.contains(.button) }
  }

  func canPress(_ label: String) -> Bool {
    button(label).map { !$0.accessibilityTraits.contains(.notEnabled) } ?? false
  }

  func says(_ words: String) -> Bool { element { $0.accessibilityLabel == words } != nil }

  func press(_ label: String) throws {
    #expect(try #require(button(label)).accessibilityActivate())
  }

  private func element(where matches: (NSObject) -> Bool) -> NSObject? {
    var elements: [NSObject] = [self]
    while let element = elements.popLast() {
      if matches(element) { return element }
      elements += (element.accessibilityElements ?? []).compactMap { $0 as? NSObject }
      elements += (element as? UIView)?.subviews ?? []
    }
    return nil
  }
}

let thisSystem = "iPhone"
