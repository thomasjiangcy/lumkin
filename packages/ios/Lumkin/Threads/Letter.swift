import Foundation

nonisolated struct Letter: Decodable, Equatable, Identifiable {
  enum State: String, Decodable {
    case waiting, going, sending, asked, done, dropped, failed, unsure, replaced
  }

  enum Press: Equatable {
    case approve, undo, discard
    case answer(String)
  }

  enum Action: Decodable, Equatable {
    case email(Email)
    case invitation(Invitation)

    private enum Kind: String, Decodable { case email, invitation }
    private enum Key: CodingKey { case kind }

    init(from decoder: Decoder) throws {
      switch try decoder.container(keyedBy: Key.self).decode(Kind.self, forKey: .kind) {
      case .email: self = .email(try Email(from: decoder))
      case .invitation: self = .invitation(try Invitation(from: decoder))
      }
    }
  }

  struct Email: Decodable, Equatable {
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
  let action: Action
  let state: State
  var question: Question?
  var replacedBy: String?
  let changedAt: Date

  var isOver: Bool { [.done, .dropped, .unsure, .replaced].contains(state) }

  var folded: String {
    switch state {
    case .dropped:
      switch action {
      case .email: String(words: .Words.emailDiscarded)
      case .invitation: String(words: .Words.invitationDiscarded)
      }
    case .unsure: String(words: .Words.emailUnsure)
    case .replaced: String(words: .Words.emailEarlierVersion)
    default:
      switch action {
      case .email(let email): email.sent
      case .invitation(let invitation): invitation.invited
      }
    }
  }
}

nonisolated extension Letter.Email {
  fileprivate var sent: String {
    let everyone = to + cc + bcc
    let first = everyone.first ?? ""

    return String(
      words: everyone.count < 2
        ? .Words.emailSentTo(who: first)
        : .Words.emailSentToOthers(who: first, count: everyone.count - 1))
  }
}

nonisolated extension Letter.Action {
  struct Words {
    let send, sendAgain, sending, sent, failed: LocalizedStringResource
  }

  var words: Words {
    switch self {
    case .email:
      Words(
        send: .Words.buttonsSend, sendAgain: .Words.buttonsSendAgain, sending: .Words.emailSending,
        sent: .Words.emailSent, failed: .Words.emailFailed)
    case .invitation:
      Words(
        send: .Words.buttonsInvite, sendAgain: .Words.buttonsTryAgain,
        sending: .Words.invitationSending, sent: .Words.invitationSent,
        failed: .Words.invitationFailed)
    }
  }

  var invitation: Invitation? {
    if case .invitation(let invitation) = self { invitation } else { nil }
  }

  fileprivate var email: Letter.Email? { if case .email(let email) = self { email } else { nil } }

  fileprivate var title: String {
    switch self {
    case .email(let email):
      email.subject.isEmpty ? String(words: .Words.emailNoSubject) : email.subject
    case .invitation(let invitation):
      invitation.title.isEmpty ? String(words: .Words.invitationNoTitle) : invitation.title
    }
  }

  fileprivate var text: String {
    switch self {
    case .email(let email): email.text
    case .invitation(let invitation): invitation.notes
    }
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
    switch action {
    case .email(let email):
      func line(
        _ said: (String) -> LocalizedStringResource, _ who: (Email) -> [String]
      ) -> Piece? {
        let now = who(email)

        return now.isEmpty
          ? nil
          : Piece(
            text: String(words: said(now.joined(separator: ", "))),
            isNew: before?.action.email.map { who($0) != now } ?? false)
      }

      return [
        line({ .Words.emailTo(who: $0) }, \.to),
        line({ .Words.emailCopyTo(who: $0) }, \.cc),
        line({ .Words.emailHiddenCopyTo(who: $0) }, \.bcc),
        showsFrom ? line({ .Words.emailFrom(who: $0) }, { [$0.account] }) : nil,
      ].compactMap(\.self)
    case .invitation(let invitation):
      let was = before?.action.invitation

      return marked(invitation, since: was) { $0.when(asOf: changedAt) }
        + marked(invitation, since: was) { [$0.repeats(asOf: changedAt)].compactMap(\.self) }
        + marked(invitation, since: was) {
          showsFrom ? [String(words: .Words.emailFrom(who: $0.account))] : []
        }
    }
  }

  func subject(since before: Letter?) -> Piece {
    Piece(
      text: action.title,
      isNew: before.map { $0.action.title != action.title } ?? false)
  }

  func underTitle(since before: Letter?) -> [Piece] {
    guard let invitation = action.invitation else { return [] }
    let was = before?.action.invitation

    return marked(invitation, since: was) { $0.place.isEmpty ? [] : [$0.place] }
      + marked(invitation, since: was) {
        $0.videoCall ? [String(words: .Words.invitationVideoCall)] : []
      }
  }

  func isNew(_ guest: Invitation.Guest, since before: Letter?) -> Bool {
    before?.action.invitation.map { was in !was.guests.contains { $0.email == guest.email } }
      ?? false
  }

  private func marked(
    _ now: Invitation, since before: Invitation?, _ say: (Invitation) -> [String]
  ) -> [Piece] {
    let was = before.map(say)

    return say(now).enumerated().map { index, text in
      Piece(
        text: text, isNew: was.map { !$0.indices.contains(index) || $0[index] != text } ?? false)
    }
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
