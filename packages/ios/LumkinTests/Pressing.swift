import Testing
import UIKit

extension UIWindow {
  func button(_ label: String) -> NSObject? {
    var elements: [NSObject] = [self]
    while let element = elements.popLast() {
      if element.accessibilityLabel == label, element.accessibilityTraits.contains(.button) {
        return element
      }
      elements += (element.accessibilityElements ?? []).compactMap { $0 as? NSObject }
      elements += (element as? UIView)?.subviews ?? []
    }
    return nil
  }

  func press(_ label: String) throws {
    #expect(try #require(button(label)).accessibilityActivate())
  }
}
