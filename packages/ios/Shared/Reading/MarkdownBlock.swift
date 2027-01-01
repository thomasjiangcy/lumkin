import SwiftUI

nonisolated enum MarkdownBlock: Equatable {
  struct Line: Equatable {
    let marker: String?
    let depth: Int
    var words: AttributedString
  }

  case words(AttributedString)
  case heading(AttributedString)
  case list([Line])
  case quote(AttributedString)
  case code(String)
  case table([[AttributedString]])
  case rule

  static func blocks(in text: String) -> [MarkdownBlock] {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .full)

    guard !text.contains(/(?m)^\[\^[^\]]+\]:/),
      let parsed = try? AttributedString(markdown: text, options: options),
      !parsed.characters.isEmpty
    else { return [.words(AttributedString(text))] }

    var blocks: [MarkdownBlock] = []
    var items: Set<Int> = []
    var row: Int?
    var table: Int?

    for (intent, range) in parsed.runs[\.presentationIntent] {
      let words = readable(AttributedString(parsed[range]))
      let parts = intent?.components ?? []

      switch parts.first?.kind {
      case .header:
        blocks.append(.heading(words))
      case .codeBlock:
        blocks.append(.code(String(words.characters).trimmingCharacters(in: .newlines)))
      case .thematicBreak:
        blocks.append(.rule)
      case .tableCell(let column):
        if case .table(var rows) = blocks.last, table == parts[2].identity {
          if row != parts[1].identity { rows.append([]) }
          fill(&rows[rows.count - 1], to: column, with: words)
          blocks[blocks.count - 1] = .table(rows)
        } else {
          var cells: [AttributedString] = []
          fill(&cells, to: column, with: words)
          blocks.append(.table([cells]))
        }
        row = parts[1].identity
        table = parts[2].identity
      default:
        if let line = line(words, parts, &items) {
          if case .list(let lines) = blocks.last {
            blocks[blocks.count - 1] = .list(lines + [line])
          } else {
            blocks.append(.list([line]))
          }
        } else if parts.contains(where: { $0.kind == .blockQuote }) {
          blocks.append(.quote(words))
        } else {
          blocks.append(.words(words))
        }
      }
    }
    return blocks
  }

  static func plain(_ text: String) -> String {
    let words = lines(in: text, marked: false).joined(separator: " ")
    return String(words.replacing(/\s+/, with: " ").prefix(200))
  }

  static func lines(in text: String, marked: Bool = true) -> [String] {
    blocks(in: text).flatMap { block -> [String] in
      switch block {
      case .words(let words), .heading(let words), .quote(let words): [String(words.characters)]
      case .list(let lines):
        lines.map { line in
          let words = String(line.words.characters)
          return marked ? line.marker.map { "\($0) \(words)" } ?? words : words
        }
      case .code(let code): [code]
      case .table(let rows): rows.joined().map { String($0.characters) }
      case .rule: []
      }
    }
  }

  private static func fill(
    _ cells: inout [AttributedString], to column: Int, with words: AttributedString
  ) {
    while cells.count < column { cells.append("") }
    cells.append(words)
  }

  private static func line(
    _ words: AttributedString, _ parts: [PresentationIntent.IntentType], _ items: inout Set<Int>
  ) -> Line? {
    guard
      let at = parts.firstIndex(where: { if case .listItem = $0.kind { true } else { false } }),
      case .listItem(let ordinal) = parts[at].kind
    else { return nil }
    let isOrdered = parts.count > at + 1 && parts[at + 1].kind == .orderedList
    let isFirst = items.insert(parts[at].identity).inserted
    let depth = parts.count { if case .listItem = $0.kind { true } else { false } }

    return Line(
      marker: isFirst ? (isOrdered ? "\(ordinal)." : "•") : nil, depth: depth - 1, words: words)
  }

  private static func readable(_ words: AttributedString) -> AttributedString {
    var words = words
    words.presentationIntent = nil

    for run in words.runs {
      if let link = run.link {
        if ["http", "https", "mailto", "tel"].contains(link.scheme?.lowercased()) {
          words[run.range].underlineStyle = .single
        } else {
          words[run.range].link = nil
        }
      }
    }
    return words
  }
}
