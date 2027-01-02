import SwiftUI
import Testing
import UIKit

@testable import Lumkin

private let words = "Boots\nand\na cot"

@Observable private final class Written {
  var draft = ""
}

private struct Box: View {
  @Bindable var written: Written

  var body: some View {
    Dock(
      writing: Writing(draft: $written.draft, startsTyping: true), label: "Write",
      isOffline: false, ground: .bg)
  }
}

private struct PlainField: View {
  @Bindable var written: Written
  @FocusState private var isTyping: Bool

  var body: some View {
    TextField("Write", text: $written.draft, axis: .vertical)
      .focused($isTyping)
      .onAppear { isTyping = true }
  }
}

extension UIView {
  fileprivate var typing: UITextView? {
    isFirstResponder ? self as? UITextView : subviews.lazy.compactMap(\.typing).first
  }
}

extension UITextView {
  fileprivate func writeLastWordAgain(composing: Bool) throws {
    let start = try #require(position(from: endOfDocument, offset: -3))
    let last = try #require(textRange(from: start, to: endOfDocument))

    if composing {
      selectedTextRange = last
      setMarkedText("cot", selectedRange: NSRange(location: 3, length: 0))
    } else {
      replace(last, withText: "cot")
    }
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct TextFieldWorkaroundTests {
  @Test(arguments: [false, true])
  func clearsAfterTheLastWordIsWrittenAgain(composing: Bool) async throws {
    let written = Written()
    let window = try shown(Box(written: written))
    try await until("It's typing") { window.typing != nil }
    let field = try #require(window.typing)
    let empty = field.bounds.height

    field.insertText(words)
    try await until("The box grows") { field.bounds.height > empty }
    try field.writeLastWordAgain(composing: composing)
    try await Task.sleep(for: .seconds(0.3))
    #expect(written.draft == words)

    written.draft = ""
    try await until("The box is empty again") {
      field.text.isEmpty && field.bounds.height == empty
    }
    #expect(written.draft.isEmpty)
    window.hide()
  }

  @Test func isNeededWhileAPlainFieldKeepsTheWords() async throws {
    let written = Written()
    let window = try shown(PlainField(written: written))
    try await until("It's typing") { window.typing != nil }
    let field = try #require(window.typing)

    field.insertText(words)
    try await Task.sleep(for: .seconds(0.3))
    try field.writeLastWordAgain(composing: false)
    try await Task.sleep(for: .seconds(0.3))
    written.draft = ""
    try await Task.sleep(for: .seconds(0.5))
    #expect(field.text == words)
    window.hide()
  }
}
