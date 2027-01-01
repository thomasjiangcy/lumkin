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

  @Test func keepsTheLinesAScriptPrinted() {
    let blocks = MarkdownBlock.blocks(
      in: "\\*3\\* open\\_jobs\\\n\u{a0}\u{a0}- Ana\\\n1\\. first\n\ndone")
    let said = blocks.map { block in
      if case .words(let words) = block { String(words.characters) } else { "" }
    }

    #expect(said == ["*3* open_jobs\n\u{a0}\u{a0}- Ana\n1. first", "done"])
  }
}
