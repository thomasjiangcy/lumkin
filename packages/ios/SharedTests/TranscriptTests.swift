import Foundation
import Testing

@testable import Lumkin

private let morning = 1_796_000_400_000

private struct Told {
  var showSteps = true
  var parent: String?
  var threads: [String] = []
  var waiting: [String] = []
  var newAfter: Int?
  var sent: [SentMessage] = []
  var held: [String] = []

  func items(_ events: String...) throws -> [ThreadItem] { try items(events) }

  func items(_ events: [String]) throws -> [ThreadItem] {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    let logged = events.enumerated().map { Self.logged($0.offset + 1, $0.element) }
    let read = try decoder.decode(
      ThreadRead.self,
      from: Data(
        """
        {"parent": \(parent.map { Self.logged(0, $0) } ?? "null"), "showSteps": \(showSteps),
        "earlier": null, "readUpTo": null, "events": [\(logged.joined(separator: ","))],
        "waiting": [\(waiting.joined(separator: ","))], "asks": [], "held": [\(held.joined(separator: ","))],
        "threads": [\(threads.joined(separator: ","))]}
        """.utf8))
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "Asia/Tokyo"))
    calendar.locale = Locale(identifier: "en_GB")
    var transcript = Transcript()
    transcript.clock = Clock(
      now: Date(timeIntervalSince1970: Double(morning) / 1000), calendar: calendar)
    transcript.parent = read.parent
    transcript.showSteps = read.showSteps
    transcript.events = showSteps ? read.events : read.events.withoutFinishedSteps
    transcript.waiting = read.waiting
    transcript.threads = read.threads
    transcript.newAfter = newAfter
    transcript.letters = (read.held ?? []).compactMap(\.value)
    transcript.sent = sent
    transcript.findSent()
    return transcript.items
  }

  private static func logged(_ seq: Int, _ event: String) -> String {
    #"{"id": "e\#(seq)", "seq": \#(seq), "threadId": "t", "createdAt": \#(morning), \#(event)}"#
  }
}

private func input(_ text: String, _ queueId: String = "q1", at time: Int = morning) -> String {
  """
  "type": "input", "data": {"queueId": "\(queueId)", "authorId": "a", "receivedAt": \(time),
  "content": [{"type": "text", "text": "\(text)"}]}
  """
}

private func responded(_ parts: String..., stop: String = "stop", error: String? = nil) -> String {
  """
  "type": "model-responded", "data": {"api": "a", "provider": "p", "model": "m",
  "content": [\(parts.joined(separator: ","))], "stopReason": "\(stop)",
  "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}
  \(error.map { ", \"error\": \($0)" } ?? "")}
  """
}

private func text(_ words: String) -> String { #"{"type": "text", "text": "\#(words)"}"# }

private func call(_ id: String, _ name: String, _ arguments: String = "{}") -> String {
  #"{"type": "toolCall", "id": "\#(id)", "name": "\#(name)", "arguments": \#(arguments)}"#
}

private func finished(_ id: String, isError: Bool = false, _ facts: String = "") -> String {
  #""type": "tool-finished", "data": {"toolCallId": "\#(id)", "isError": \#(isError)\#(facts)}"#
}

private func ended(_ reason: String = "done") -> String {
  #""type": "turn-finished", "data": {"reason": "\#(reason)"}"#
}

private func thread(on event: String, replies: Int = 2) -> String {
  """
  {"id": "side", "parentEventId": "\(event)", "replies": \(replies), "latest": "Yes.",
  "working": false, "unread": true, "asking": false}
  """
}

extension ThreadItem {
  fileprivate var words: String {
    switch kind {
    case .day(let name): "day \(name)"
    case .you(let message): "you \(message.text)"
    case .lumkin(let message):
      [
        "lumkin", message.from, message.steps.isEmpty ? nil : "[\(message.steps.summary)]",
        message.about, message.files.isEmpty ? nil : "files \(message.files.map(\.shownName))",
        message.text,
      ].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " ")
    case .working(let words): "working \(words?.doing ?? "")"
    case .connected(let words): words
    case .failed(let words): "failed \(words.said)"
    case .letter(let letter, let before):
      "letter \(letter.subject(since: nil).text)\(before == nil ? "" : " again")"
    case .stopped: "stopped"
    case .new: "new"
    }
  }
}

private func held(
  _ id: String, _ subject: String, _ state: String = "waiting", replacedBy: String? = nil,
  kind: String = "email"
) -> String {
  """
  {"id": "\(id)", "toolCallId": "c", "state": "\(state)", "changedAt": \(morning),
  "goesAt": null, "question": null, "problem": null, "link": null,
  "replacedBy": \(replacedBy.map { "\"\($0)\"" } ?? "null"),
  "action": {"kind": "\(kind)", "account": "ana@example.com", "to": ["cy@example.com"], "cc": [],
  "bcc": [], "subject": "\(subject)", "text": "Hi", "replyTo": null}}
  """
}

struct TranscriptTests {
  @Test(arguments: [true, false])
  func putsALetterUnderWhatLumkinSaysAboutIt(showSteps: Bool) throws {
    let told = Told(
      showSteps: showSteps,
      held: [
        held("one", "Dinner", "replaced", replacedBy: "two"), held("two", "Dinner on Friday"),
      ])
    let steps = showSteps ? "[Wrote an email] " : ""

    #expect(
      try told.items(
        input("Ask Cy about dinner"), responded(call("a", "email__compose"), stop: "toolUse"),
        finished("a", #", "held": "one""#), responded(text("How's this?")), ended(),
        input("Friday is better", "q2"), responded(call("b", "email__compose"), stop: "toolUse"),
        finished("b", #", "held": "two""#), responded(text("Moved it.")), ended()
      ).map(\.words) == [
        "day Today", "you Ask Cy about dinner", "lumkin \(steps)How's this?", "letter Dinner",
        "you Friday is better", "lumkin \(steps)Moved it.", "letter Dinner on Friday again",
      ])
  }

  private func shared(_ card: String) -> String {
    """
    "type": "sent", "data": {"automationId": "a", "name": "The Lims", "runThreadId": "r",
    "card": {"id": "\(card)", "group": "The Lims", "why": "Cy asked."},
    "content": [{"type": "text", "text": "Ana isn't free."}]}
    """
  }

  @Test(arguments: [true, false])
  func showsACardLumkinSentByItselfInsteadOfItsWords(showSteps: Bool) throws {
    let card = """
      {"id": "one", "toolCallId": "c", "state": "outdated", "changedAt": \(morning),
      "goesAt": null, "question": null, "problem": null, "link": null, "replacedBy": null,
      "action": {"kind": "share", "group": {"threadId": "g", "name": null},
      "words": "Ana isn't free.", "why": "Cy asked.",
      "from": [{"kind": "event", "id": "e", "version": "1"}], "until": null}}
      """
    let items = try Told(showSteps: showSteps, held: [card]).items(shared("one"), shared("two"))

    #expect(items.map(\.words) == ["day Today", "letter Share with the group?"])
    #expect(items.last?.event != nil)
  }

  @Test func leavesOutACardItDoesNotKnow() throws {
    let told = Told(showSteps: false, held: [held("one", "Dinner", kind: "invitation")])

    #expect(
      try told.items(
        input("Invite Cy"), responded(call("a", "email__compose"), stop: "toolUse"),
        finished("a", #", "held": "one""#), responded(text("How's this?")), ended()
      ).map(\.words) == ["day Today", "you Invite Cy", "lumkin How's this?"])
  }

  private let search = [
    input("Where should I stay?"),
    responded(
      #"{"type": "thinking", "thinking": "**Searching**\nNear the station."}"#,
      call("c1", "web__search"), stop: "toolUse"),
    finished("c1"),
    responded(text("Two look good."), call("c2", "web__fetch"), stop: "toolUse"),
    finished("c2", isError: true),
    responded(text("Stay at Tombo-no-yu.")),
    ended(),
  ]

  @Test func putsWhatItDidOnTheAnswer() throws {
    let items = try Told().items(
      search[0], search[1], search[2], search[3], search[4], search[5], search[6])

    #expect(
      items.map(\.words) == [
        "day Today", "you Where should I stay?", "lumkin Two look good.",
        "lumkin [Searched the web, read a page] Stay at Tombo-no-yu.",
      ])
    guard case .lumkin(let message) = items.last?.kind else { return }
    #expect(message.steps.count == 3)
    #expect(message.steps[0].kind == .thought(heading: "Searching", text: "Near the station."))
  }

  @Test func saysWhatCameOfEachStep() throws {
    let items = try Told().items(
      input("Where should I stay?"),
      responded(
        call("c1", "web__search", #"{"objective": "rooms near the station"}"#),
        call("c2", "web__search", #"{"objective": "nothing"}"#),
        call("c3", "web__fetch", #"{"url": "https://a.example/old"}"#),
        call("c4", "web__fetch", #"{"url": "https://www.b.example/"}"#),
        call("c5", "workspace__read", #"{"path": "notes/trip.md"}"#),
        call("c6", "workspace__edit", #"{"path": "notes/trip.md"}"#),
        call("c7", "workspace__edit", #"{"path": "notes/trip.md"}"#),
        call("c8", "workspace__shell", #"{"command": "ls"}"#),
        call("c9", "web__fetch", #"{"url": "javascript:alert(1)"}"#),
        call("c10", "web__fetch", #"{"url": "https://d.example/x"}"#),
        call("c11", "workspace__edit", #"{"path": "a.md"}"#), stop: "toolUse"),
      finished(
        "c1",
        """
        , "pages": [{"url": "https://a.example/new", "title": "A"},
        {"url": "https://www.b.example/", "title": "B"},
        {"url": "https://c.example/", "title": "C"}, {"url": "https://c.example/"}]
        """),
      finished("c2", #", "pages": []"#),
      finished("c3", #", "pages": [{"url": "https://a.example/new", "title": "A, whole"}]"#),
      finished("c4", isError: true),
      finished("c5", #", "file": {"path": "notes/trip.md"}"#),
      finished("c6", #", "file": {"path": "notes/trip.md", "added": 2, "removed": 1}"#),
      finished("c7"), finished("c8", isError: true), finished("c9"), finished("c10"),
      finished("c11", #", "file": {"path": "a.md", "added": 1, "removed": 1}"#),
      responded(text("Stay at A.")), ended())
    guard case .lumkin(let message) = items.last?.kind else {
      Issue.record("The answer is missing")
      return
    }
    let steps = message.steps.titled

    #expect(
      steps.map { [$0.title, $0.fact] } == [
        ["Rooms near the station", "4 pages found"], ["Nothing", "Nothing found"],
        ["A, whole", "a.example"], ["B", "Didn't load"], ["trip.md", "Read"],
        ["trip.md", "2 lines added, 1 line removed"], ["trip.md", "Edited"], ["ls", "Failed"],
        ["javascript:alert(1)", nil], ["d.example/x", nil], ["a.md", "1 line changed"],
      ])
    #expect(steps.otherPages(from: steps[0]).map(\.title) == ["C"])
    #expect(steps[2].page?.absoluteString == "https://a.example/new")
    #expect(steps[3].page?.absoluteString == "https://www.b.example/")
    #expect(steps[8].page == nil)
    #expect(
      steps[5].file
        == TouchedFile(thread: "t", event: "e8", path: "notes/trip.md", added: 2, removed: 1))
    #expect(steps[6].file == nil)
  }

  @Test func leavesFinishedStepsOutUnlessAskedFor() throws {
    let items = try Told(showSteps: false).items(
      search[0], search[1], search[2], search[3], search[4], search[5], search[6])

    #expect(
      items.map(\.words) == [
        "day Today", "you Where should I stay?", "lumkin Two look good.",
        "lumkin Stay at Tombo-no-yu.",
      ])
  }

  @Test func showsWhatItSentBeforeTheWordsThatFollow() throws {
    let sending = [
      input("Make me a packing list"),
      responded(text("One moment."), call("c1", "thread__send_files"), stop: "toolUse"),
      """
      "type": "tool-finished", "data": {"toolCallId": "c1", "isError": false, "sent": [
      {"type": "file", "hash": "a1", "mediaType": "application/pdf", "size": 84000,
      "name": "list.pdf"}]}
      """,
      responded(text("Here you go.")), ended(),
    ]
    let sent = try Told().items(sending[0], sending[1], sending[2])
    let answered = try Told(newAfter: 2).items(
      sending[0], sending[1], sending[2], sending[3], sending[4])
    let withoutSteps = try Told(showSteps: false).items(
      sending[0], sending[1], sending[2], sending[3], sending[4])
    let you = ["day Today", "you Make me a packing list", "lumkin One moment."]
    let file = "lumkin files [\"list.pdf\"]"

    #expect(sent.map(\.words) == you + ["lumkin [Sent files]", file, "working "])
    #expect(
      answered.map(\.words)
        == you + ["lumkin [Sent files]", "new", file, "lumkin Here you go."])
    #expect(withoutSteps.map(\.words) == you + [file, "lumkin Here you go."])
    #expect(Set(answered.map(\.id)).count == answered.count)
  }

  @Test func keepsTrackOfWhatElseItWasDoing() throws {
    func sent(_ call: String, _ name: String) -> String {
      """
      "type": "tool-finished", "data": {"toolCallId": "\(call)", "isError": false, "sent": [
      {"type": "file", "hash": "a1", "mediaType": "application/pdf", "size": 1, "name": "\(name)"}]}
      """
    }
    let calls = responded(
      call("c1", "thread__send_files"), call("c2", "workspace__shell"),
      call("c3", "thread__send_files"), stop: "toolUse")
    let shown = try Told().items(
      input("Send both"), calls, sent("c1", "one.pdf"), finished("c2", isError: true),
      sent("c3", "two.pdf"))
    let hidden = try Told(showSteps: false).items(
      input("Send both"), calls, sent("c1", "one.pdf"), finished("c2", isError: true),
      sent("c3", "two.pdf"), ended("stopped"))

    #expect(
      shown.suffix(3).map(\.words)
        == ["lumkin files [\"one.pdf\"]", "lumkin files [\"two.pdf\"]", "working "])
    guard case .lumkin(let message) = shown[2].kind else {
      Issue.record("The steps are missing")
      return
    }
    let states = message.steps.map { step -> Step.State? in
      if case .tool(_, let state) = step.kind { state } else { nil }
    }
    #expect(states == [.done, .failed, .done])
    #expect(Set(shown.map(\.id)).count == shown.count)
    #expect(
      hidden.suffix(3).map(\.words)
        == ["lumkin files [\"one.pdf\"]", "lumkin files [\"two.pdf\"]", "stopped"])
  }

  @Test func showsWhatItIsDoingInTheReplysPlace() throws {
    let thinking = try Told().items(search[0])
    let searching = try Told().items(search[0], search[1])
    let reading = try Told().items(search[0], search[1], search[2], search[3])
    let answered = try Told().items(
      search[0], search[1], search[2], search[3], search[4], search[5])

    #expect(thinking.last?.words == "working ")
    #expect(searching.last?.words == "working searching the web for \(ToolWords.gap)")
    #expect(thinking.last?.id == searching.last?.id)
    #expect(reading.dropLast().last?.words == "lumkin Two look good.")
    #expect(reading.last?.words.hasPrefix("working ") == true)
    #expect(reading.last?.id == answered.last?.id)
  }

  @Test func saysWhatStillRunsUnderTheAnswerToAnotherMessage() throws {
    let started =
      #""type": "tool-started", "data": {"toolCallId": "c1", "name": "web__search", "arguments": {}}"#
    let events = [
      input("Look it up"), responded(call("c1", "web__search"), stop: "toolUse"), started,
      input("And hi", "q2"), responded(text("Hello.")),
    ]
    let answered = try Told(showSteps: false).items(
      events[0], events[1], events[2], events[3], events[4])
    let after = try Told(showSteps: false).items(
      events[0], events[1], events[2], events[3], events[4], finished("c1"),
      responded(text("Found it.")))

    #expect(
      answered.map(\.words) == [
        "day Today", "you Look it up", "you And hi", "lumkin Hello.",
        "working searching the web for \(ToolWords.gap)",
      ])
    #expect(after.last?.words == "lumkin Found it.")
    #expect(after.last?.id == answered.last?.id)
  }

  @Test func showsAStepStillRunningOnceAndThenWithTheReplyThatUsesIt() throws {
    let started = #""type": "tool-started", "data": {"toolCallId": "c1"}"#
    let asked = [
      input("Look it up"), responded(call("c1", "web__search"), stop: "toolUse"), started,
      input("And my dentist?", "q2"),
    ]
    let answered =
      asked + [
        responded(call("c2", "calendar__events"), stop: "toolUse"), finished("c2"),
        responded(text("At 10:30.")),
      ]
    let read = answered + [finished("c1")]
    let told = Told()
    let reading = try told.items(asked)
    let waiting = try told.items(answered)
    let using = try told.items(read)
    let done = try told.items(read + [responded(text("Found it.")), ended()])
    let steps = done.map { $0.message?.steps.map(\.id) ?? [] }

    #expect(
      reading.map(\.words) == ["day Today", "you Look it up", "you And my dentist?", "working "])
    #expect(waiting.last?.words == "working searching the web for \(ToolWords.gap)")
    #expect(waiting.flatMap { $0.message?.steps ?? [] }.map(\.id) == ["tool-c2"])
    #expect(using.last?.words == "working ")
    #expect(steps == [[], [], [], ["tool-c2"], ["tool-c1"]])
    #expect(Set([waiting, using, done].map { $0.last?.id }).count == 1)
  }

  @Test func keepsALetterUnderTheReplyWhenAnotherStepCarriedOn() throws {
    func started(_ id: String) -> String {
      #""type": "tool-started", "data": {"toolCallId": "\#(id)"}"#
    }
    let items = try Told(held: [held("one", "Dinner")]).items(
      input("Look it up and ask Cy"),
      responded(call("a", "email__compose"), call("b", "web__search"), stop: "toolUse"),
      started("a"), started("b"), input("And my dentist?", "q2"), responded(text("At 10:30.")),
      finished("a", #", "held": "one""#), finished("b"), responded(text("Both are done.")), ended())
    let replies = items.suffix(3)

    #expect(replies.map { $0.message?.text } == ["At 10:30.", "Both are done.", nil])
    #expect(replies.map { $0.message?.steps.map(\.id) ?? [] } == [[], ["tool-a", "tool-b"], []])
    #expect(replies.last?.isLetter == true)
  }

  @Test func saysAStepThatWasHeldBackWasSkipped() throws {
    let items = try Told().items(
      input("Add eggs"), responded(call("c1", "web__search"), stop: "toolUse"),
      finished("c1", isError: true, #", "skipped": true"#), input("No eggs", "q2"))

    #expect(items[2].words.hasPrefix("lumkin [Skipped searching the web") == true)
  }

  @Test func knowsWhichEventEachReplyIs() throws {
    let items = try Told().items(
      search[0], search[1], search[2], search[3], search[4], search[5], search[6],
      input("And dinner?", "q2"), responded(stop: "error"), ended("failed"))

    #expect(items.map(\.event) == [nil, nil, "e4", "e6", nil, "e10"])
  }

  @Test func knowsWhenEachMessageWasSent() throws {
    let written = morning - 60_000
    let items = try Told().items(input("Hi", at: written), responded(text("Hello")), ended())
    let times = items.compactMap { item in
      switch item.kind {
      case .you(let message), .lumkin(let message): message.at
      default: nil
      }
    }
    #expect(times.map { $0.timeIntervalSince1970 * 1000 } == [Double(written), Double(morning)])
  }

  @Test func showsAMessageThatIsStillWaiting() throws {
    let waiting = try Told(waiting: [
      #"{"id": "q1", "createdAt": \#(morning), "content": [{"type": "text", "text": "Hi"}]}"#
    ]).items()
    let taken = try Told().items(input("Hi"))

    #expect(waiting.map(\.words) == ["day Today", "you Hi", "working "])
    #expect(waiting.map(\.id) == taken.map(\.id))
    #expect(waiting.map(\.words) == taken.map(\.words))
  }

  @Test func showsWhatWasSentUntilItTurnsUp() throws {
    let first = SentMessage(key: "k1", text: "Hi", after: 1)
    let second = SentMessage(key: "k2", text: "Hi", after: 1)
    let before = input("Hi", "q0")
    let hi = #"{"id": "q2", "createdAt": \#(morning), "content": [{"type": "text", "text": "Hi"}]}"#

    func yours(_ told: Told, _ events: String...) throws -> [String] {
      let items = try events.count == 1 ? told.items(events[0]) : told.items(events[0], events[1])
      return items.filter { $0.words == "you Hi" }.map(\.id)
    }

    let none = try yours(Told(sent: [first, second]), before)
    let one = try yours(Told(sent: [first, second]), before, input("Hi", "q1"))
    let both = try yours(Told(waiting: [hi], sent: [first, second]), before, input("Hi", "q1"))
    #expect(none.count == 3)
    #expect(one == none)
    #expect(both == none)
  }

  @Test func aThreadCanStartOnWhatWasSaidOnceItIsTakenIn() throws {
    let items = try Told().items(input("Hi"), responded(text("Hello."), text("How are you?")))
    let events = items.map { item -> String? in
      switch item.kind {
      case .you(let message), .lumkin(let message): message.event
      default: nil
      }
    }

    #expect(events == [nil, "e1", nil, "e2"])
  }

  @Test func putsAThreadUnderTheMessageItIsOn() throws {
    let items = try Told(threads: [thread(on: "e2"), thread(on: "e4", replies: 0)]).items(
      input("Hi"), responded(text("Hello."), text("How are you?")), ended(), input("Fine", "q2"))
    let threads = items.map { item -> Int? in
      switch item.kind {
      case .you(let message), .lumkin(let message): message.thread?.replies
      default: nil
      }
    }

    #expect(threads == [nil, nil, nil, 2, nil, nil])
  }

  @Test func startsAThreadWithTheMessageItIsOn() throws {
    let items = try Told(
      parent: responded(call("c1", "workspace__read"), text("It's ready.")),
      threads: [thread(on: "e0")],
      newAfter: 1
    ).items(input("Which one?"), responded(text("The first.")), ended())

    #expect(
      items.map(\.words) == ["lumkin It's ready.", "you Which one?", "new", "lumkin The first."])
  }

  @Test func saysWhyATurnEnded() throws {
    let limit =
      #"{"message": "No", "retryable": true, "reason": "TimeoutError", "provider": "claude_plan"}"#
    let items = try Told().items(
      input("Hi"), responded(stop: "error", error: limit), ended("failed"), input("Again", "q2"),
      ended("stopped"), input("And again", "q3"), ended("failed"))

    #expect(
      items.map(\.words) == [
        "day Today", "you Hi", "failed Claude took too long to reply.", "you Again", "stopped",
        "you And again", "failed Lumkin couldn't finish this.",
      ])
  }

  @Test func givesBackWhatWasRefusedUntilSomethingElseIsSaid() throws {
    let refusal = #"{"message": "No", "reason": "ContentPolicyError", "provider": "chatgpt_plan"}"#
    let refused = [
      input("Book it"), input("By Friday", "q2"), responded(stop: "error", error: refusal),
      ended("failed"),
    ]
    let last = try #require(try Told().items(refused[0], refused[1], refused[2], refused[3]).last)
    let after = try Told().items(
      refused[0], refused[1], refused[2], refused[3], input("Never mind", "q3"), ended())

    #expect(last.refused == Asked(text: "Book it\n\nBy Friday", files: []))
    #expect(after.allSatisfy { $0.refused == nil })
  }

  @Test func showsWhatLumkinSentOnItsOwn() throws {
    let tomorrow = morning + 86_400_000
    let items = try Told().items(
      #""type": "sent", "data": {"content": [{"type": "text", "text": "Hi, I'm Lumkin."}]}"#,
      """
      "type": "sent", "data": {"automationId": "a1",
      "content": [{"type": "text", "text": "Water the plants."}]}
      """,
      """
      "type": "sent", "data": {"automationId": "a2", "name": "Morning summary",
      "content": [{"type": "text", "text": "Rain from three."}]}
      """,
      """
      "type": "sent", "data": {"automationId": "a3", "content": [],
      "event": {"title": "Dentist", "place": "Ebisu",
      "from": \(tomorrow), "to": \(tomorrow + 1_800_000), "allDay": false}}
      """,
      #""type": "run-failed", "data": {"name": "Evening summary"}"#)

    #expect(
      items.map(\.words) == [
        "day Today", "lumkin Hi, I'm Lumkin.", "lumkin Reminder Water the plants.",
        "lumkin Morning summary Rain from three.",
        "lumkin Dentist Tomorrow, 10:00 to 10:30, at Ebisu",
        "failed Evening summary didn't finish.",
      ])
  }

  @Test func saysHowACardWasAnswered() throws {
    let asked = [
      input("Connect my calendar"),
      responded(call("c1", "settings__connect", #"{"service": "google"}"#), stop: "toolUse"),
      #""type": "tool-finished", "data": {"toolCallId": "c1", "isError": false, "asked": true}"#,
      responded(text("Go ahead.")), ended(),
    ]
    let answer = { (words: String) in
      #""type": "answered", "data": {"toolCallId": "c1", \#(words)}"#
    }
    let waiting = try Told().items(asked[0], asked[1], asked[2], asked[3], asked[4])
    let connected = try Told().items(
      asked[0], asked[1], asked[2], asked[3], asked[4],
      answer(
        #""answer": "connected", "connected": {"kind": "google", "account": "ana@example.com"}"#))
    let declined = try Told().items(
      asked[0], asked[1], asked[2], asked[3], asked[4], answer(#""answer": "declined""#))

    #expect(waiting.last?.words == "lumkin [Asked about connecting Google] Go ahead.")
    #expect(
      connected.suffix(2).map(\.words) == [
        "lumkin [Connected ana@example.com] Go ahead.", "Connected ana@example.com",
      ])
    #expect(declined.last?.words == "lumkin [Skipped connecting Google] Go ahead.")
  }

  @Test func namesAStepFromBeforeItsToolWasRenamed() throws {
    let items = try Told().items(
      input("Disconnect Google"), responded(call("c1", "disconnect"), stop: "toolUse"),
      #""type": "answered", "data": {"toolCallId": "c1", "answer": "connected"}"#)

    #expect(items.contains { $0.words == "Used disconnect" })
  }

  @Test func saysWhatLumkinWasAllowed() throws {
    let allowed = try Told().items(
      input("Reply to the dentist"),
      responded(
        call("c1", "settings__request_permission", #"{"permission": "write_drafts"}"#),
        stop: "toolUse"),
      #""type": "tool-finished", "data": {"toolCallId": "c1", "isError": false, "asked": true}"#,
      responded(text("Once you allow it.")), ended(),
      #"""
      "type": "answered", "data": {"toolCallId": "c1", "answer": "connected", "connected":
        {"kind": "permission", "account": "ana@example.com", "permission": "write_drafts"}}
      """#)

    #expect(
      allowed.suffix(2).map(\.words) == [
        "lumkin [Got permission to write drafts] Once you allow it.",
        "Lumkin can write drafts in ana@example.com",
      ])
  }

  @Test func namesEachDayOnce() throws {
    let day = 86_400_000
    let items = try Told().items(
      input("One", "q1", at: morning - 2 * day), ended(), input("Two", "q2", at: morning - day),
      ended(), input("Three", "q3", at: morning - day), ended(), input("Four", "q4"), ended())

    #expect(
      items.map(\.words) == [
        "day Saturday 28 November", "you One", "day Yesterday", "you Two", "you Three", "day Today",
        "you Four",
      ])
  }

  @Test func givesARepeatedDayItsOwnName() throws {
    let items = try Told().items(
      input("One", "q1"), ended(), input("Two", "q2", at: morning - 86_400_000), ended(),
      input("Three", "q3"), ended())

    #expect(items.filter { $0.words == "day Today" }.count == 2)
    #expect(Set(items.map(\.id)).count == items.count)
  }

  @Test func leavesOutWhatItDoesNotKnowYet() throws {
    let items = try Told().items(
      input("Hi"), #""type": "something-new", "data": {"for": "a later app"}"#,
      responded(#"{"type": "drawing", "lines": 3}"#, text("Hello.")), ended())

    #expect(items.map(\.words) == ["day Today", "you Hi", "lumkin Hello."])
  }

  @Test func givesEveryRowItsOwnName() throws {
    let items = try Told(newAfter: 2).items(
      search[0], search[1], search[2], search[3], search[4], search[5], search[6],
      input("Thanks", "q2"), responded(text("Any time.")), ended(), input("Bye", "q3"))

    #expect(Set(items.map(\.id)).count == items.count)
  }
}
