import Testing

@testable import Lumkin

struct SaidPartTests {
  @Test func keepsWordsTogetherAndSetsTablesApart() {
    let text = "One\n\n- Two\n\n```\nthree\n```\n\nFour\n\n---\n\nFive"
    let kinds = SaidPart.parts(of: MarkdownBlock.blocks(in: text)).map { part in
      switch part {
      case .prose(let blocks): "prose \(blocks.count)"
      case .apart: "apart"
      }
    }

    #expect(kinds == ["prose 2", "apart", "prose 1", "apart", "prose 1"])
  }
}
