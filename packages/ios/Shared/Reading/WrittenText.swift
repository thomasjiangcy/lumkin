import SwiftUI

struct WrittenText {
  static let wideGap = "\u{2003}"

  let color: DeviceColor
  let indent: CGFloat
  let width: CGFloat?
  let resolved: (Font) -> DeviceFont

  func write(_ text: String) -> NSAttributedString { set(piece(text)) }

  func write(_ blocks: [MarkdownBlock]) -> NSAttributedString {
    let whole = NSMutableAttributedString()
    var gap = CGFloat.space8

    for block in blocks {
      guard let written = write(block) else {
        gap += .space8 + 1
        continue
      }
      if whole.length > 0 { whole.append(space(gap + block.edge)) }
      whole.append(written)
      gap = .space8 + block.edge
    }
    return whole
  }

  func edges(of blocks: [MarkdownBlock]) -> (top: CGFloat, bottom: CGFloat) {
    (blocks.first?.edge ?? 0, blocks.last?.edge ?? 0)
  }

  private func write(_ block: MarkdownBlock) -> NSAttributedString? {
    switch block {
    case .words(let words): set(line(words))
    case .heading(let words): set(line(words, .lumkinBody.weight(.semibold)))
    case .quote(let words): set(line(words), from: .space12)
    case .code(let code):
      set(
        piece(code, .lumkinSmall.monospaced()), from: .space12, factor: .leadingText,
        font: .lumkinSmall)
    case .list(let lines):
      joined(lines.indices.map { write(lines[$0], isLast: $0 == lines.count - 1) }, by: "\n")
    case .table(let rows): write(rows)
    case .rule: nil
    }
  }

  private func write(_ rows: [[AttributedString]]) -> NSAttributedString {
    let cells = rows.enumerated().map { row, cells in
      cells.map { line($0, .lumkinBody.weight(row == 0 ? .semibold : .regular)) }
    }
    var stops: [CGFloat] = []
    for column in 0..<(cells.map(\.count).max() ?? 0) {
      let widest = cells.compactMap { $0.count > column ? $0[column].size().width : nil }.max()
      stops.append((stops.last ?? 0) + (widest ?? 0) + .space16)
    }
    let body = resolved(.lumkinBody)
    let height = body.pointSize * .leadingMessage
    let room = width ?? .greatestFiniteMagnitude
    let fits = (stops.last ?? 0) - .space16 <= room
    return joined(
      cells.enumerated().map { row, cells in
        let whole = set(joined(cells, by: fits ? "\t" : Self.wideGap), stops: stops)
        let takes = lines(in: whole, within: room, each: height)
        let took = cells.map { lines(in: $0, within: indent * 5.6, each: body.lineHeight) }.max()
        let after = row == rows.count - 1 ? 0 : .space16 + 1
        return set(
          whole, after: after + max(CGFloat((took ?? 1) - takes) * height, 0),
          stops: stops)
      }, by: "\n")
  }

  private func lines(in text: NSAttributedString, within width: CGFloat, each height: CGFloat)
    -> Int
  {
    let size = CGSize(width: width, height: .greatestFiniteMagnitude)
    let taken = text.boundingRect(with: size, options: .usesLineFragmentOrigin, context: nil)
    return max(Int((taken.height / height).rounded()), 1)
  }

  private func write(_ item: MarkdownBlock.Line, isLast: Bool) -> NSAttributedString {
    let after = isLast ? 0 : CGFloat.space4
    let start = CGFloat(item.depth) * indent
    guard let mark = item.marker else {
      return set(line(item.words), from: start + indent, after: after)
    }

    let marker = NSMutableAttributedString(
      attributedString: piece(mark, .lumkinBody.monospacedDigit()))
    let width = marker.size().width
    let gap = piece(" ")
    let kerned = NSMutableAttributedString(attributedString: gap)
    kerned.addAttribute(
      .kern, value: CGFloat.space8 - gap.size().width, range: NSRange(location: 0, length: 1))
    let text = start + max(indent, width + .space8)

    return set(
      joined([marker, kerned, line(item.words)], by: ""), from: text,
      first: text - .space8 - width, after: after)
  }

  private func line(_ words: AttributedString, _ font: Font = .lumkinBody) -> NSAttributedString {
    joined(
      words.runs.map { run in
        let intent = run.inlinePresentationIntent ?? []
        var font = font
        if intent.contains(.stronglyEmphasized) { font = font.weight(.semibold) }
        if intent.contains(.emphasized) { font = font.italic() }
        if intent.contains(.code) { font = font.monospaced() }

        var looks: [NSAttributedString.Key: Any] = [:]
        looks[.link] = run.link
        if intent.contains(.code) { looks[.backgroundColor] = DeviceColor(.bg) }
        if intent.contains(.strikethrough) {
          looks[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
        }
        return piece(String(words[run.range].characters), font, looks)
      }, by: "")
  }

  private func piece(
    _ text: String, _ font: Font = .lumkinBody, _ looks: [NSAttributedString.Key: Any] = [:]
  ) -> NSAttributedString {
    NSAttributedString(
      string: text,
      attributes: looks.merging([.font: resolved(font), .foregroundColor: color]) { $1 })
  }

  private func set(
    _ text: NSAttributedString, from start: CGFloat = 0, first: CGFloat? = nil,
    after gap: CGFloat = 0, factor: CGFloat = .leadingMessage, font: Font = .lumkinBody,
    stops: [CGFloat] = []
  ) -> NSAttributedString {
    let font = resolved(font)
    let style = NSMutableParagraphStyle()
    style.minimumLineHeight = font.lineHeight
    style.maximumLineHeight = font.lineHeight
    style.lineSpacing = font.pointSize * factor - font.lineHeight
    style.lineBreakStrategy = .standard
    style.headIndent = start
    style.firstLineHeadIndent = first ?? start
    style.paragraphSpacing = gap
    style.tabStops = stops.map { NSTextTab(textAlignment: .left, location: $0) }
    let set = NSMutableAttributedString(attributedString: text)
    set.addAttribute(
      .paragraphStyle, value: style, range: NSRange(location: 0, length: set.length))
    return set
  }

  private func space(_ height: CGFloat) -> NSAttributedString {
    let style = NSMutableParagraphStyle()
    style.minimumLineHeight = height
    style.maximumLineHeight = height
    let gap = NSMutableAttributedString(string: "\n\n", attributes: [.font: resolved(.lumkinBody)])
    gap.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 1, length: 1))
    return gap
  }

  private func joined(_ parts: [NSAttributedString], by gap: String) -> NSAttributedString {
    let whole = NSMutableAttributedString()

    for (index, part) in parts.enumerated() {
      if index > 0 { whole.append(piece(gap)) }
      whole.append(part)
    }
    return whole
  }
}

extension MarkdownBlock {
  fileprivate var edge: CGFloat {
    if case .code = self { .space12 } else { 0 }
  }
}
