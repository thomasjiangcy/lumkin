import Foundation
import Testing

@testable import Lumkin

struct MarkdownBlockTests {
  @Test func keepsTwoTablesApart() {
    let blocks = MarkdownBlock.blocks(
      in: "| A | B |\n|---|---|\n| 1 | 2 |\n\n<!-- -->\n\n| C | D |\n|---|---|\n| 3 | 4 |")
    let rows = blocks.compactMap { if case .table(let rows) = $0 { rows.count } else { nil } }

    #expect(rows == [2, 2])
  }

  @Test func keepsWhatAFootnoteSays() {
    let text = "It leaves at nine[^1].\n\n[^1]: Ten on Sundays."

    #expect(MarkdownBlock.blocks(in: text) == [.words(.init(text))])
  }
}
