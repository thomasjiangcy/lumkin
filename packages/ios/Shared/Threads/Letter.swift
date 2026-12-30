import Foundation

nonisolated struct Letter: Decodable, Equatable, Identifiable {
  enum State: String, Decodable {
    case waiting, going, sending, asked, done, dropped, failed, unsure, replaced, outdated
  }

  enum Press: Equatable {
    case approve, undo, discard
    case answer(String)
  }

  enum Action: Decodable, Equatable {
    case email(Email)
    case invitation(Invitation)
    case share(Share)

    private enum Kind: String, Decodable { case email, invitation, share }
    private enum Key: CodingKey { case kind }

    init(from decoder: Decoder) throws {
      switch try decoder.container(keyedBy: Key.self).decode(Kind.self, forKey: .kind) {
      case .email: self = .email(try Email(from: decoder))
      case .invitation: self = .invitation(try Invitation(from: decoder))
      case .share: self = .share(try Share(from: decoder))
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

  struct Share: Decodable, Equatable {
    struct Group: Decodable, Equatable { var name: String? }

    let group: Group
    let words: String
    let why: String
    var record: Record?
  }

  enum Record: Decodable, Equatable {
    struct Calendar: Decodable, Equatable { let name: String }

    struct Event: Decodable, Equatable, Timed {
      var title: String
      var place: String
      var notes: String
      var starts: String
      var ends: String
      var timeZone: String?
      var abroad: Bool
      var nextDates: [String]
      var lastDate: String?
      var goesOn: Bool
      var calendar: Calendar?
    }

    case note(String)
    case event(Event)

    private enum Kind: String, Decodable { case note, event }
    private enum Key: CodingKey { case kind, text }

    init(from decoder: Decoder) throws {
      let values = try decoder.container(keyedBy: Key.self)

      switch try values.decode(Kind.self, forKey: .kind) {
      case .note: self = .note(try values.decode(String.self, forKey: .text))
      case .event: self = .event(try Event(from: decoder))
      }
    }
  }

  struct Question: Decodable, Equatable {
    struct Choice: Decodable, Equatable {
      let value: String
      let label: String
    }

    let message: String
    let title: String
    let choices: [Choice]

    func worded(for email: Letter.Email) -> Question {
      let isOnePerson = (email.to + email.cc + email.bcc).count == 1
      let labels: [String: LocalizedStringResource] = [
        "ALLOW_ONCE": .Words.buttonsAllowOnce,
        "ALLOW_AUDIENCE_ALWAYS": isOnePerson
          ? .Words.buttonsAlwaysAllowPerson : .Words.buttonsAlwaysAllowPeople,
        "ALLOW_TOOL_ALWAYS": .Words.buttonsAlwaysAllowAnyone,
        "DENY_ONCE": .Words.buttonsDontAllow,
      ]
      let known = choices.compactMap { choice in
        labels[choice.value].map { Choice(value: choice.value, label: String(words: $0)) }
      }

      return known.count == choices.count
        ? Question(message: "", title: String(words: .Words.emailGmailAsks), choices: known)
        : self
    }
  }

  let id: String
  let action: Action
  let state: State
  var question: Question?
  var answer: String?
  var replacedBy: String?
  let changedAt: Date

  var asked: Question? {
    guard state == .asked, case .email(let email) = action else { return nil }
    return question?.worded(for: email)
  }

  var record: Record? { state == .asked ? action.share?.record : nil }

  var isOver: Bool { [.done, .dropped, .unsure, .replaced, .outdated].contains(state) }

  var folded: String {
    switch state {
    case .dropped: String(words: action.words.discarded)
    case .unsure: String(words: action.words.unsure)
    case .outdated: String(words: .Words.shareOutdated)
    case .replaced: String(words: .Words.emailEarlierVersion)
    default:
      switch action {
      case .email(let email): email.sent
      case .invitation(let invitation): invitation.invited
      case .share(let share): share.shared(answer)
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

nonisolated extension Letter.Share {
  fileprivate var asked: String {
    String(words: group.name.map { .Words.shareWith(group: $0) } ?? .Words.shareWithGroup)
  }

  fileprivate var askedAlways: String {
    String(words: group.name.map { .Words.shareAlways(group: $0) } ?? .Words.shareAlwaysGroup)
  }

  fileprivate func shared(_ answer: String?) -> String {
    let words: LocalizedStringResource =
      switch answer {
      case "record":
        group.name.map { .Words.shareAlwaysShared(group: $0) } ?? .Words.shareAlwaysSharedGroup
      case "calendar":
        group.name.map { .Words.shareCalendarShared(group: $0) } ?? .Words.shareCalendarSharedGroup
      default:
        group.name.map { .Words.shareSharedWith(group: $0) } ?? .Words.shareSharedWithGroup
      }
    return String(words: words)
  }
}

nonisolated extension Letter.Record {
  var calendar: Calendar? { if case .event(let event) = self { event.calendar } else { nil } }

  fileprivate func shown(asOf now: Date) -> Letter.Shown {
    switch self {
    case .note(let text): Letter.Shown(words: text)
    case .event(let event):
      Letter.Shown(
        title: event.title.isEmpty ? String(words: .Words.invitationNoTitle) : event.title,
        when: event.when(asOf: now),
        under: [
          event.repeats(asOf: now), event.place.isEmpty ? nil : event.place,
          event.calendar.map { String(words: .Words.shareOnCalendar(name: $0.name)) },
        ].compactMap(\.self),
        words: event.notes)
    }
  }
}

nonisolated extension Letter.Action {
  struct Words {
    let send, sendAgain, discard, sending, sent, failed, discarded, unsure: LocalizedStringResource
  }

  var words: Words {
    switch self {
    case .email:
      Words(
        send: .Words.buttonsSend, sendAgain: .Words.buttonsSendAgain,
        discard: .Words.buttonsDiscard, sending: .Words.emailSending, sent: .Words.emailSent,
        failed: .Words.emailFailed, discarded: .Words.emailDiscarded, unsure: .Words.emailUnsure)
    case .invitation:
      Words(
        send: .Words.buttonsInvite, sendAgain: .Words.buttonsTryAgain,
        discard: .Words.buttonsDiscard, sending: .Words.invitationSending,
        sent: .Words.invitationSent, failed: .Words.invitationFailed,
        discarded: .Words.invitationDiscarded, unsure: .Words.emailUnsure)
    case .share:
      Words(
        send: .Words.buttonsAllow, sendAgain: .Words.buttonsTryAgain,
        discard: .Words.buttonsDontAllow, sending: .Words.shareSharing, sent: .Words.shareShared,
        failed: .Words.shareFailed, discarded: .Words.shareNotShared, unsure: .Words.shareUnsure)
    }
  }

  var invitation: Invitation? {
    if case .invitation(let invitation) = self { invitation } else { nil }
  }

  var share: Letter.Share? { if case .share(let share) = self { share } else { nil } }

  var email: Letter.Email? { if case .email(let email) = self { email } else { nil } }

  fileprivate var title: String {
    switch self {
    case .email(let email):
      email.subject.isEmpty ? String(words: .Words.emailNoSubject) : email.subject
    case .invitation(let invitation):
      invitation.title.isEmpty ? String(words: .Words.invitationNoTitle) : invitation.title
    case .share(let share): share.asked
    }
  }

  fileprivate var text: String {
    switch self {
    case .email(let email): email.text
    case .invitation(let invitation): invitation.notes
    case .share: ""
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

  struct Shown: Equatable {
    var title: String?
    var when: [String] = []
    var under: [String] = []
    let words: String

    var paragraphs: [Paragraph] {
      words.paragraphs.map { Paragraph(pieces: [Piece(text: $0)]) }
    }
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

      return marked(invitation, since: was) {
        showsFrom ? [String(words: .Words.emailFrom(who: $0.account))] : []
      }
    case .share: return []
    }
  }

  func subject(since before: Letter?) -> Piece {
    Piece(
      text: record == nil ? action.title : action.share?.askedAlways ?? "",
      isNew: action.share == nil && before.map { $0.action.title != action.title } ?? false)
  }

  func when(since before: Letter?) -> [Piece] {
    guard let invitation = action.invitation else { return [] }

    return marked(invitation, since: before?.action.invitation) { $0.when(asOf: changedAt) }
  }

  func underTitle(since before: Letter?) -> [Piece] {
    if record != nil { return [Piece(text: String(words: .Words.shareAllOfIt))] }
    guard let invitation = action.invitation else { return [] }
    let was = before?.action.invitation

    return marked(invitation, since: was) { [$0.repeats(asOf: changedAt)].compactMap(\.self) }
      + marked(invitation, since: was) { $0.place.isEmpty ? [] : [$0.place] }
      + marked(invitation, since: was) {
        $0.videoCall ? [String(words: .Words.invitationVideoCall)] : []
      }
  }

  var shown: Shown? {
    action.share.map { record?.shown(asOf: changedAt) ?? Shown(words: $0.words) }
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
