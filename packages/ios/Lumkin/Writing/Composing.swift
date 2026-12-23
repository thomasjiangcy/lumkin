import UIKit

extension UIApplication {
  func finishWord() -> Bool {
    let window = connectedScenes.lazy.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    guard let field = window?.firstResponder as? any UITextInput, field.markedTextRange != nil
    else { return false }

    field.unmarkText()
    return true
  }
}

extension UIView {
  fileprivate var firstResponder: UIView? {
    isFirstResponder ? self : subviews.lazy.compactMap(\.firstResponder).first
  }
}
