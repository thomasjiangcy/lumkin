import SwiftUI

struct MessageWords: View {
  let text: String
  let mine: Bool
  let lifted: Lifted?
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  var body: some View {
    if mine {
      LongWords(text: text, toggle: toggle)
    } else {
      SaidWords(parts: SaidPart.parts(of: MarkdownBlock.blocks(in: text)))
    }
  }
}

struct PlainWords: View {
  let text: String

  var body: some View { SelectableText(words: .plain(text), color: .onAccent) }
}

nonisolated enum SaidPart: Equatable {
  case prose([MarkdownBlock])
  case apart(MarkdownBlock)

  static func parts(of blocks: [MarkdownBlock]) -> [SaidPart] {
    blocks.reduce(into: []) { parts, block in
      switch block {
      case .words, .heading, .list:
        if case .prose(let before) = parts.last {
          parts[parts.count - 1] = .prose(before + [block])
        } else {
          parts.append(.prose([block]))
        }
      case .quote, .code, .table, .rule: parts.append(.apart(block))
      }
    }
  }
}

private struct SaidWords: View {
  let parts: [SaidPart]

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      ForEach(parts.indices, id: \.self) { index in
        switch parts[index] {
        case .prose(let blocks): SelectableText(words: .said(blocks), color: .ink)
        case .apart(let block): SaidBlock(block: block).textSelection(.enabled)
        }
      }
    }
    .font(.lumkinBody)
  }
}
