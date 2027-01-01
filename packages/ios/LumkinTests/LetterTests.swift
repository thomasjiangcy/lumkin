import SwiftUI
import Testing

@testable import Lumkin

private func letter(
  _ state: Letter.State = .waiting, to: [String] = ["cy@example.com"], copy: [String] = [],
  hidden: [String] = [], text: String = "Hi", changedAt: TimeInterval = 1, id: String = "letter",
  question: Letter.Question? = nil
) -> Letter {
  Letter(
    id: id,
    action: .email(
      Letter.Email(
        account: "ana@example.com", to: to, cc: copy, bcc: hidden, subject: "Dinner",
        text: text)),
    state: state, question: question, changedAt: Date(timeIntervalSince1970: changedAt))
}

struct LetterChangesTests {
  private struct Shown: Equatable {
    var isLittleChanged = false
    var marked: [String] = []
    var changed: [Int] = []
  }

  private func shown(_ text: String, since before: String) -> Shown {
    let (paragraphs, isLittleChanged) = letter(text: text).text(since: letter(text: before))
    let whole = letter(text: text).text(since: nil).paragraphs

    #expect(
      paragraphs.map { $0.pieces.map(\.text).joined() }
        == whole.map { $0.pieces.map(\.text).joined() })
    return Shown(
      isLittleChanged: isLittleChanged,
      marked: paragraphs.flatMap(\.pieces).filter(\.isNew).map(\.text),
      changed: paragraphs.indices.filter { paragraphs[$0].isChanged })
  }

  @Test func keepsEveryParagraphAndLineAsItWasWritten() {
    let (paragraphs, isLittleChanged) =
      letter(text: "Hi Cy,\r\n\r\nSee you.\n \n\nThanks,\nAna\n").text(since: nil)

    #expect(!isLittleChanged)
    #expect(
      paragraphs.map { $0.pieces.map(\.text) } == [["Hi Cy,"], ["See you."], ["Thanks,\nAna\n"]])
  }

  @Test func marksOnlyTheSentencesThatAreNew() {
    #expect(
      shown(
        "Hi,\n\nIt broke. Could you come on Friday? Thanks.\n\nAna",
        since: "Hi,\n\nIt broke. Could you come? Thanks.\n\nAna")
        == Shown(isLittleChanged: true, marked: ["Could you come on Friday?"], changed: [1]))
  }

  @Test func marksTheWholeParagraphWhenASentenceWent() {
    #expect(
      shown("Hi,\n\nIt broke.\n\nAna", since: "Hi,\n\nIt broke. Twice.\n\nAna")
        == Shown(isLittleChanged: true, marked: ["It broke."], changed: [1]))
  }

  @Test func marksAParagraphThatWasAdded() {
    #expect(
      shown("Hi,\n\nOne.\n\nTwo.\n\nAna", since: "Hi,\n\nOne.\n\nAna")
        == Shown(isLittleChanged: true, marked: ["Two."], changed: [2]))
  }

  @Test(arguments: [
    ("Hi,\n\nOne.\n\nAna", "Hi,\n\nOne.\n\nTwo.\n\nAna"),
    ("Hey,\n\n1.\n\n2.\n\nBye", "Hi,\n\nOne.\n\nTwo.\n\nAna"),
    ("Hey", "Hi"), ("Hi,\n\nAna", "Hi,\n\nAna"),
  ])
  func doesNotCallItALittle(text: String, before: String) {
    #expect(shown(text, since: before) == Shown())
  }

  @Test func saysEveryoneItGoesToAndMarksWhoIsNew() {
    let more = letter(to: ["cy@example.com", "di@example.com"], hidden: ["bo@example.com"])

    #expect(
      more.lines(since: letter(), showsFrom: true) == [
        Letter.Piece(text: "To cy@example.com, di@example.com", isNew: true),
        Letter.Piece(text: "Hidden copy to bo@example.com", isNew: true),
        Letter.Piece(text: "From ana@example.com"),
      ])
    #expect(
      letter().lines(since: nil, showsFrom: false) == [Letter.Piece(text: "To cy@example.com")])
  }

  @Test func saysHowItEndedInOneLine() {
    #expect(letter(.done).folded == "Sent to cy@example.com")
    #expect(
      letter(.done, copy: ["di@example.com"], hidden: ["bo@example.com"]).folded
        == "Sent to cy@example.com and 2 others")
    #expect(letter(.dropped).folded == "Not sent")
    #expect(letter(.replaced).folded == "Earlier version")
    #expect(letter(.unsure).folded == "This may not have been sent")
  }

  @Test func keepsTheNewestOfEach() {
    let (sent, going) = (letter(.done, changedAt: 3), letter(.going, changedAt: 2))
    let other = letter(id: "other")

    #expect([sent].latest(with: [going, other]) == [sent, other])
    #expect([going].latest(with: [sent]) == [sent])
  }
}

@Observable private final class Desk {
  var letter: Letter
  var presses: [Letter.Press] = []
  var isReached = true

  init(_ letter: Letter) { self.letter = letter }

  func press(_ letter: Letter, _ press: Letter.Press) throws {
    presses.append(press)
    if !isReached { throw URLError(.notConnectedToInternet) }
  }
}

private struct OnDesk: View {
  let desk: Desk

  var body: some View {
    LetterCard(
      letter: desk.letter, before: nil, letters: Letters(press: desk.press),
      toggle: { _, change in change() })
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct LetterTests {
  private let failure = String(words: .Words.cardsFailed)

  @Test func sendsUndoesAndFoldsOnceItIsSent() async throws {
    let desk = Desk(letter())
    let window = try shown(OnDesk(desk: desk))

    try await until("It can be sent") { window.button("Send") != nil }
    #expect(!window.says("Flame"))
    try window.press("Send")
    try await until("It waits for the answer") { window.button("Sending…") != nil }
    try await until("Send is pressed") { desk.presses == [.approve] }

    desk.letter = letter(.going, changedAt: 2)
    try await until("It can be undone") { window.button("Undo") != nil }
    try window.press("Undo")
    try await until("Undo is pressed") { desk.presses == [.approve, .undo] }

    desk.letter = letter(.done, changedAt: 3)
    try await until("It folds") { window.button("Sent to cy@example.com") != nil }
    #expect(!window.says("Hi"))
    try window.press("Sent to cy@example.com")
    try await until("It opens again") { window.says("Hi") }
  }

  @Test func invitesAndSaysWhoWasInvited() async throws {
    func dinner(_ state: Letter.State, _ changedAt: TimeInterval) -> Letter {
      let invitation = Invitation(
        account: "ana@example.com", title: "Dinner", place: "At home", notes: "",
        starts: "2027-01-09T19:00", ends: "2027-01-09T22:00", timeZone: "Asia/Tokyo",
        abroad: false, nextDates: [], lastDate: nil, goesOn: false, videoCall: false,
        guests: [Invitation.Guest(name: "Maya", email: "maya@example.com")], alsoTold: [])
      return Letter(
        id: "letter", action: .invitation(invitation), state: state,
        changedAt: Date(timeIntervalSince1970: changedAt))
    }
    let desk = Desk(dinner(.waiting, 1))
    let window = try shown(OnDesk(desk: desk))

    try await until("It can be sent") { window.button("Invite") != nil }
    #expect(window.says("At home"))
    #expect(window.button("Send") == nil)
    try window.press("Invite")
    try await until("Invite is pressed") { desk.presses == [.approve] }

    desk.letter = dinner(.done, 2)
    try await until("It folds") { window.button("Invited Maya") != nil }
    #expect(!window.says("At home"))
  }

  @Test func asksBeforeSharingWithAGroup() async throws {
    func share(
      _ state: Letter.State, _ changedAt: TimeInterval = 1, with group: String? = "The Lims",
      saying words: String = "Ana isn't free on Friday."
    ) -> Letter {
      Letter(
        id: "letter",
        action: .share(
          Letter.Share(
            group: Letter.Share.Group(name: group), words: words, why: "Cy asked about dinner.")),
        state: state, changedAt: Date(timeIntervalSince1970: changedAt))
    }
    let desk = Desk(share(.waiting))
    let window = try shown(OnDesk(desk: desk))

    try await until("It can be allowed") { window.button("Allow") != nil }
    for words in ["Share with The Lims?", "Ana isn't free on Friday.", "Cy asked about dinner."] {
      #expect(window.says(words))
    }
    #expect(window.button("Discard") == nil)
    try window.press("Don't allow")
    try await until("The no goes") { desk.presses == [.discard] }
    desk.letter = share(.waiting, 2)
    try await until("It waits again") { window.button("Allow") != nil }
    try window.press("Allow")
    try await until("The yes goes") { desk.presses == [.discard, .approve] }

    desk.letter = share(.done, 3)
    try await until("It folds") { window.button("Shared with The Lims") != nil }
    #expect(!window.says("Cy asked about dinner."))

    #expect(share(.done, with: nil).folded == "Shared with the group")
    #expect(share(.dropped).folded == "Not shared")
    #expect(share(.outdated).folded == "Out of date, not shared")
    #expect(share(.unsure).folded == "This may not have been shared")
    #expect(share(.outdated).isOver)
    #expect(
      !share(.waiting, saying: "Ana is out.").subject(since: share(.replaced)).isNew)
  }

  @Test func asksOnceWhetherAGroupCanKnowANote() throws {
    func note(_ state: Letter.State, with group: String?) -> Letter {
      Letter(
        id: "letter",
        action: .share(
          Letter.Share(
            group: Letter.Share.Group(name: group), words: "Leo can't eat nuts.",
            why: "Cy asked about cake.", record: .note("Leo can't eat nuts."))),
        state: state, changedAt: Date(timeIntervalSince1970: 1))
    }
    let window = try shown(OnDesk(desk: Desk(note(.waiting, with: "The Lims"))))

    for words in ["Can The Lims know this?", "Leo can't eat nuts.", "Cy asked about cake."] {
      #expect(window.says(words))
    }
    #expect(window.button("Allow") != nil)
    #expect(window.button("Always allow") == nil)
    #expect(note(.waiting, with: nil).subject(since: nil).text == "Can the group know this?")
    #expect(note(.done, with: "The Lims").folded == "Shared with The Lims")
  }

  @Test func showsTheEventItselfBeforeAlwaysSharingIt() async throws {
    func share(
      _ state: Letter.State, _ changedAt: Int = 1, answer: String? = nil, record: String? = nil
    ) throws -> Letter {
      let event = """
        {"kind": "event", "title": "Fertility clinic", "place": "Shibuya", "notes": "Bring the form.",
        "starts": "2027-01-12T18:00", "ends": "2027-01-12T19:00", "timeZone": "Asia/Tokyo",
        "abroad": false, "nextDates": [], "lastDate": null, "goesOn": false,
        "calendar": {"id": "c", "name": "Family"}}
        """
      let decoder = JSONDecoder()
      decoder.dateDecodingStrategy = .millisecondsSince1970
      return try decoder.decode(
        Letter.self,
        from: Data(
          """
          {"id": "letter", "state": "\(state.rawValue)", "changedAt": \(changedAt),
          "answer": \(answer.map { "\"\($0)\"" } ?? "null"),
          "action": {"kind": "share", "group": {"name": "The Lims"}, "words": "Ana is out.",
          "why": "Cy asked.", "record": \(record ?? event)}}
          """.utf8))
    }
    let desk = Desk(try share(.waiting))
    let window = try shown(OnDesk(desk: desk))

    try await until("It can be always allowed") { window.button("Always allow") != nil }
    #expect(!window.says("Fertility clinic"))
    try window.press("Always allow")
    try await until("It asks for the event") { desk.presses == [.answer("always")] }

    desk.letter = try share(.asked, 2)
    try await until("It shows the event") { window.says("Fertility clinic") }
    for words in [
      "Always share this with The Lims?", "They can see all of this, and any later changes.",
      "Shibuya", "On the Family calendar", "Bring the form.",
    ] {
      #expect(window.says(words))
    }
    #expect(!window.says("Cy asked."))
    #expect(window.button("Allow") == nil)
    try window.press("Whole calendar")
    try await until("The calendar goes") { desk.presses.last == .answer("calendar") }
    desk.letter = try share(.asked, 3)
    try await until("It can go back") {
      window.button("Back").map { !$0.accessibilityTraits.contains(.notEnabled) } ?? false
    }
    try window.press("Back")
    try await until("Back goes") { desk.presses.last == .answer("back") }
    desk.letter = try share(
      .asked, 4,
      record: """
        {"kind": "event", "title": "Job interview", "place": "", "notes": "",
        "starts": "2027-01-14T10:00", "ends": "2027-01-14T11:00", "timeZone": "Asia/Tokyo",
        "abroad": false, "nextDates": [], "lastDate": null, "goesOn": false, "calendar": null}
        """)
    try await until("It shows the event") { window.says("Job interview") }
    #expect(window.button("Whole calendar") == nil)
    try window.press("Always allow")
    try await until("The event goes") { desk.presses.last == .answer("record") }

    desk.letter = try share(.going, 5, answer: "record")
    try await until("It's on its way") { window.says("Sharing…") }
    #expect(window.button("Undo") == nil)
    desk.letter = try share(.waiting, 6, record: "null")
    try await until("An email can only be allowed once") { window.button("Allow") != nil }
    #expect(window.button("Always allow") == nil)
    #expect(try share(.done, answer: "record").folded == "Always shared with The Lims")
    #expect(try share(.done, answer: "calendar").folded == "Whole calendar shared with The Lims")
  }

  @Test func saysWhenAPressDidNotGetThrough() async throws {
    let desk = Desk(letter())
    let window = try shown(OnDesk(desk: desk))
    desk.isReached = false

    try await until("It can be discarded") { window.button("Discard") != nil }
    try window.press("Discard")
    try await until("It says so") { window.says(failure) }
    #expect(desk.presses == [.discard])
    #expect(window.button("Send") != nil)

    desk.letter = letter(.sending, changedAt: 2)
    try await until("It moves on") { !window.says(failure) }
  }

  @Test func asksForGmailsOkInPlainWords() async throws {
    let question = Letter.Question(
      message: "To: cy@example.com", title: "Allow lumkin to use send_message for this recipient?",
      choices: [
        Letter.Question.Choice(value: "ALLOW_ONCE", label: "Allow once"),
        Letter.Question.Choice(
          value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient"),
        Letter.Question.Choice(value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool"),
        Letter.Question.Choice(value: "DENY_ONCE", label: "Don't allow"),
      ])
    let desk = Desk(letter(.asked, question: question))
    let window = try shown(OnDesk(desk: desk))

    try await until("It asks") { window.says("Gmail needs your OK to send this.") }
    #expect(!window.says("To: cy@example.com"))
    #expect(window.button("Allow once") != nil)
    #expect(window.button("Always allow for anyone") != nil)
    #expect(window.button("Don't allow") != nil)
    try window.press("Always allow for this person")
    try await until("The answer goes") { desk.presses == [.answer("ALLOW_AUDIENCE_ALWAYS")] }
  }

  @Test func asksInGooglesOwnWordsWhenAChoiceIsNew() async throws {
    let question = Letter.Question(
      message: "It goes to **cy@example.com**.", title: "Send this?",
      choices: [
        Letter.Question.Choice(value: "ONCE", label: "Allow once"),
        Letter.Question.Choice(value: "NO", label: "Don't allow"),
      ])
    let desk = Desk(letter(.asked, question: question))
    let window = try shown(OnDesk(desk: desk))

    try await until("It asks") { window.says("Send this?") }
    #expect(window.says("It goes to cy@example.com."))
    #expect(window.button("Send") == nil)
    try window.press("Allow once")
    try await until("The answer goes") { desk.presses == [.answer("ONCE")] }
  }

  @Test func pressesTheButtonsOfARealLetter() async throws {
    let server = try await RealLumkin.connected()
    let parent = try #require(
      try await server.read("main", after: nil).events.last {
        if case .responded(let responded) = $0.what { responded.isReply } else { false }
      })
    let id = try await server.startThread(on: parent.id)
    try await RealLumkin.addLetter(to: id)
    let thread = LiveThread(
      on: parent, id: id, server: server, drafts: try .some(),
      source: .lumkin(server, kept: .some()))

    @MainActor func now() async throws -> Letter {
      try await thread.refresh()
      let letters = thread.items.compactMap {
        if case .letter(let letter, _) = $0.kind { letter } else { nil }
      }
      return try #require(letters.first)
    }

    #expect(
      try await now().text(since: nil).paragraphs.map { $0.pieces.map(\.text) } == [
        ["Is 7pm still fine?"]
      ])
    #expect(try await now().state == .waiting)
    for (press, state) in [
      (Letter.Press.approve, Letter.State.going), (.undo, .waiting), (.discard, .dropped),
    ] {
      try await thread.press(try await now(), press)
      #expect(try await now().state == state)
    }
    let letter = try await now()
    await #expect(throws: LumkinServer.Failure.self) {
      try await thread.press(letter, .answer("ONCE"))
    }
  }
}
