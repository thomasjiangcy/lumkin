import SwiftUI
import Testing

func shown(_ view: some View) throws -> UIWindow {
  let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
  let window = UIWindow(windowScene: scene)
  window.rootViewController = UIHostingController(rootView: view)
  window.makeKeyAndVisible()
  return window
}

extension UIWindow {
  var isShowingSheet: Bool {
    rootViewController?.presentedViewController.map { !$0.isBeingDismissed } ?? false
  }

  func button(_ label: String) -> NSObject? {
    element { $0.accessibilityLabel == label && $0.accessibilityTraits.contains(.button) }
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
