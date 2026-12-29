import UIKit

final class TypingField {
  weak var view: UITextView?

  func finishWord() -> Bool {
    guard let view, view.isFirstResponder, view.markedTextRange != nil else { return false }

    view.unmarkText()
    return true
  }
}
