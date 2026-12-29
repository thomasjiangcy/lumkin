import Foundation

nonisolated struct Letter: Decodable, Equatable, Identifiable {
  enum State: String, Decodable {
    case waiting, going, sending, asked, done, dropped, failed, unsure, replaced
  }

  enum Press: Equatable {
    case approve, undo, discard
    case answer(String)
  }

  struct Email: Decodable, Equatable {
    enum Kind: String, Decodable { case email }

    let kind: Kind
    let account: String
    let to: [String]
    let cc: [String]
    let bcc: [String]
    let subject: String
    let text: String
  }

  struct Question: Decodable, Equatable {
    struct Choice: Decodable, Equatable {
      let value: String
      let label: String
    }

    let message: String
    let title: String
    let choices: [Choice]
  }

  let id: String
  let action: Email
  let state: State
  var question: Question?
  var replacedBy: String?
  let changedAt: Date

  var isOver: Bool { [.done, .dropped, .unsure, .replaced].contains(state) }

  var folded: String {
    let everyone = action.to + action.cc + action.bcc
    let first = everyone.first ?? ""
    let words: LocalizedStringResource =
      switch state {
      case .dropped: .Words.emailDiscarded
      case .unsure: .Words.emailUnsure
      case .replaced: .Words.emailEarlierVersion
      default:
        everyone.count < 2
          ? .Words.emailSentTo(who: first)
          : .Words.emailSentToOthers(who: first, count: everyone.count - 1)
      }
    return String(words: words)
  }
}

nonisolated extension [Letter] {
  func latest(with others: [Letter]) -> [Letter] {
    others.reduce(into: self) { letters, letter in
      if let known = letters.firstIndex(where: { $0.id == letter.id }) {
        if letter.changedAt >= letters[known].changedAt { letters[known] = letter }
      } else {
        letters.append(letter)
      }
    }
  }
}

nonisolated extension Letter {
  struct Piece: Equatable {
    let text: String
    var isNew = false
  }

  struct Paragraph: Equatable {
    let pieces: [Piece]
    var isChanged = false
  }

  func lines(since before: Letter?, showsFrom: Bool) -> [Piece] {
    func line(
      _ said: (String) -> LocalizedStringResource, _ who: (Email) -> [String]
    ) -> Piece? {
      let now = who(action)

      return now.isEmpty
        ? nil
        : Piece(
          text: String(words: said(now.joined(separator: ", "))),
          isNew: before.map { who($0.action) != now } ?? false)
    }

    return [
      line({ .Words.emailTo(who: $0) }, \.to),
      line({ .Words.emailCopyTo(who: $0) }, \.cc),
      line({ .Words.emailHiddenCopyTo(who: $0) }, \.bcc),
      showsFrom ? line({ .Words.emailFrom(who: $0) }, { [$0.account] }) : nil,
    ].compactMap(\.self)
  }

  func subject(since before: Letter?) -> Piece {
    Piece(
      text: action.subject.isEmpty ? String(words: .Words.emailNoSubject) : action.subject,
      isNew: before.map { $0.action.subject != action.subject } ?? false)
  }

  func text(since before: Letter?) -> (paragraphs: [Paragraph], isLittleChanged: Bool) {
    let now = action.text.paragraphs
    let was = before?.action.text.paragraphs ?? []
    let start = now.same(as: was)
    let end = now.dropFirst(start).reversed().same(as: was.dropFirst(start).reversed())
    let changed = start..<(now.count - end)
    let gone = was[start..<(was.count - end)]
    let isLittleChanged =
      before != nil && !changed.isEmpty && changed.count <= 2 && changed.count < now.count
      && gone.count <= changed.count
    let said = Set(gone.flatMap(\.sentences))

    let paragraphs = now.enumerated().map { index, paragraph in
      guard isLittleChanged, changed.contains(index) else {
        return Paragraph(pieces: [Piece(text: paragraph)])
      }
      let pieces = paragraph.sentences.map {
        Piece(text: $0, isNew: !$0.isBlank && !said.contains($0))
      }
      return Paragraph(
        pieces: pieces.contains(where: \.isNew)
          ? pieces : [Piece(text: paragraph, isNew: !gone.contains(paragraph))],
        isChanged: true)
    }
    return (paragraphs, isLittleChanged)
  }
}

nonisolated extension Sequence<String> {
  fileprivate func same(as other: some Sequence<String>) -> Int {
    zip(self, other).prefix { $0 == $1 }.count
  }
}

nonisolated extension String {
  fileprivate var paragraphs: [String] {
    replacing("\r\n", with: "\n").split(separator: /\n[^\S\n]*\n+/).map(String.init)
      .filter { !$0.isBlank }
  }

  fileprivate var sentences: [String] {
    var parts: [String] = []

    enumerateSubstrings(in: startIndex..., options: [.bySentences, .substringNotRequired]) {
      _, _, whole, _ in
      let sentence = self[whole]
      let end = sentence.lastIndex { !$0.isWhitespace }.map(sentence.index(after:))
      let words = sentence[..<(end ?? sentence.startIndex)]
      let gap = sentence[(end ?? sentence.startIndex)...]
      parts += [words, gap].filter { !$0.isEmpty }.map(String.init)
    }
    return parts
  }
}
