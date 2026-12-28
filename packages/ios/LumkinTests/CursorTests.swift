import SwiftUI
import Testing

@testable import Lumkin

extension UIView {
  fileprivate var field: UITextView? {
    self as? UITextView ?? subviews.lazy.compactMap(\.field).first
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct CursorTests {
  @Test(arguments: [DynamicTypeSize.large, .accessibility1])
  func isAsTallAsTheWordsOnEveryLine(size: DynamicTypeSize) async throws {
    let writing = Writing(draft: .constant("Boots\nand\na cot"))
    let window = try shown(
      Dock(writing: writing, label: "Write", isOffline: false, ground: .bg).dynamicTypeSize(size))
    try await until("The field shows") { window.field?.text == "Boots\nand\na cot" }
    let field = try #require(window.field)
    let font = try #require(field.font)

    for offset in [0, 7, 13] {
      let place = try #require(field.position(from: field.beginningOfDocument, offset: offset))
      let height = field.caretRect(for: place).height
      #expect(abs(height - font.lineHeight) < 3, "\(height) beside \(font.lineHeight)")
    }
  }
}
