import Foundation

nonisolated struct Transcript {
  var parent: ThreadEvent?
  var events: [ThreadEvent] = []
  var waiting: [ThreadRead.Waiting] = []
  var threads: [ThreadOn] = []
  var sent: [SentMessage] = []
  var showSteps = false
  var newAfter: Int?
  var clock = Clock()

  var items: [ThreadItem] {
    var told = Telling(transcript: self)

    if let parent {
      told.tell(about: parent)
      told.keepParent()
    }
    for event in events { told.tell(about: event) }
    for message in waiting {
      told.you(message.id, message.content, at: message.createdAt)
    }
    for message in sent where !message.isInThread {
      told.you(message.key, message.content, at: message.at)
    }
    return told.finish()
  }
}

nonisolated private struct Telling {
  let transcript: Transcript

  private var items: [ThreadItem] = []
  private var turn = Turn(id: "start")
  private var day: Date?
  private var working = false
  private var replied = false
  private var failure: ModelFailure?
  private var calls: [String: Call] = [:]

  private struct Turn {
    let id: String
    var steps: [Step] = []
    var stepsSeq: Int?
    var said: [ThreadItem] = []
  }

  private enum Call {
    case current(Int)
    case shown(item: Int, step: Int)
  }

  init(transcript: Transcript) {
    self.transcript = transcript
  }

  mutating func tell(about event: ThreadEvent) {
    switch event.what {
    case .input(let input):
      failure = nil
      you(input.queueId, input.content, at: input.receivedAt, on: event)
    case .responded(let responded):
      failure = responded.error
      replied = responded.stopReason == "stop"
      if responded.stopReason != "error" { say(responded.content, in: event) }
    case .toolStarted(let started):
      update(started.toolCallId) { $0 = .running }
    case .toolFinished(let finished):
      change(finished.toolCallId) { step, _, state in
        step.pages = finished.pages
        step.file = finished.file.map { TouchedFile($0, in: event) }
        state =
          finished.stopped == true
          ? .stopped : finished.asked == true ? .waiting : finished.isError ? .failed : .done
      }
      if let files = finished.sent {
        endTurn(running: false)
        add("files-\(event.id)", .lumkin(Message(files: files, at: event.createdAt)), event.seq)
      }
    case .answered(let answered):
      tell(answered, in: event)
    case .sent(let sent):
      endTurn(running: false)
      onDay(event.createdAt, above: event.id)
      let name = sent.event?.title ?? sent.name ?? String(words: .Words.threadReminder)
      let message = Message(
        from: sent.automationId == nil ? nil : name,
        files: sent.content.files,
        text: sent.content.text,
        about: sent.event.map { transcript.clock.words(for: $0, sentAt: event.createdAt) },
        thread: thread(on: event), event: event.id, at: event.createdAt)
      add("sent-\(event.id)", .lumkin(message), event.seq)
    case .runFailed(let failed):
      endTurn(running: false)
      onDay(event.createdAt, above: event.id)
      add(
        "failed-\(event.id)",
        .failed(FailureWords(run: failed.name, failed.error, transcript.clock)), event.seq)
    case .turnFinished(let finished):
      working = false
      if finished.reason == "failed" {
        turn.said.append(
          ThreadItem(
            id: "failed-\(event.id)", kind: .failed(FailureWords(failure, transcript.clock)),
            seq: event.seq))
      }
      if finished.reason == "stopped" {
        turn.said.append(ThreadItem(id: "stopped-\(event.id)", kind: .stopped, seq: event.seq))
      }
    case .other:
      break
    }
  }

  mutating func you(
    _ queueId: String, _ content: [ContentPart], at time: Date, on event: ThreadEvent? = nil
  ) {
    let id = transcript.sent.first { $0.queueId == queueId }?.key ?? queueId
    let message = Message(
      files: content.files, text: content.text, thread: event.flatMap { thread(on: $0) },
      event: event?.id, at: time)

    endTurn(running: false)
    onDay(time, above: id)
    add("you-\(id)", .you(message), nil)
    working = true
    replied = false
  }

  mutating func keepParent() {
    endTurn(running: false)
    items = items.compactMap { item in
      var item = item

      switch item.kind {
      case .you(var message):
        message.thread = nil
        item.kind = .you(message)
      case .lumkin(var message):
        message.thread = nil
        message.steps = []
        item.kind = .lumkin(message)
        item.seq = nil
      default: return nil
      }
      return item
    }
    day = transcript.parent.map { transcript.clock.day(of: $0.createdAt) }
    turn = Turn(id: "replies")
    calls = [:]
    working = false
  }

  mutating func finish() -> [ThreadItem] {
    endTurn(running: working)

    if let after = transcript.newAfter,
      let first = items.firstIndex(where: { ($0.seq ?? 0) > after })
    {
      items.insert(ThreadItem(id: "new", kind: .new), at: first)
    }
    return items
  }

  private mutating func say(_ parts: [ModelPart], in event: ThreadEvent) {
    for (index, part) in parts.enumerated() {
      switch part {
      case .thinking(let words) where part.isStep:
        let (heading, text) = Self.thought(words)
        step("thought-\(event.id)-\(index)", .thought(heading: heading, text: text), event.seq)
      case .toolCall(let id, let name, let arguments) where part.isStep:
        let words = ToolWords(for: name, arguments)
        calls[id] = .current(
          step(
            "tool-\(id)", .tool(words, .asked), event.seq,
            about: Step.Subject(of: name, arguments)))
      case .text(let text) where !text.isBlank:
        let isLast = parts[(index + 1)...].allSatisfy {
          if case .text(let text) = $0 { text.isBlank } else { true }
        }
        turn.said.append(
          ThreadItem(
            id: "said-\(event.id)-\(parts.count - index)",
            kind: .lumkin(
              Message(
                text: text, thread: isLast ? thread(on: event) : nil,
                event: isLast ? event.id : nil, at: event.createdAt)),
            seq: event.seq))
      default:
        break
      }
    }
  }

  @discardableResult
  private mutating func step(
    _ id: String, _ kind: Step.Kind, _ seq: Int, about subject: Step.Subject? = nil
  ) -> Int {
    for said in turn.said {
      if case .lumkin(let message) = said.kind {
        turn.steps.append(Step(id: said.id, kind: .said(message.text)))
      }
      turn.stepsSeq = turn.stepsSeq ?? said.seq
    }
    turn.said.removeAll(where: \.isMessage)
    turn.steps.append(Step(id: id, kind: kind, subject: subject))
    turn.stepsSeq = turn.stepsSeq ?? seq
    return turn.steps.count - 1
  }

  private mutating func tell(_ answered: ThreadEvent.Answered, in event: ThreadEvent) {
    var did = answered.connected?.words
    let hasWords = did != nil && answered.connected?.kind != "permission"

    change(answered.toolCallId) { _, words, state in
      did = did ?? words.plainDone
      if answered.answer == "declined" {
        state = .skipped
      } else {
        state = .done
        if hasWords, let did { words = ToolWords(words.doing, did, code: words.code) }
      }
    }
    if answered.answer == "connected", let did {
      endTurn(running: false)
      add("answered-\(event.id)", .connected(did.uppercasedFirst), nil)
    }
  }

  private mutating func update(_ call: String, _ update: (inout Step.State) -> Void) {
    change(call) { _, _, state in update(&state) }
  }

  private mutating func change(
    _ call: String, _ change: (inout Step, inout ToolWords, inout Step.State) -> Void
  ) {
    func changed(_ step: Step) -> Step {
      guard case .tool(var words, var state) = step.kind else { return step }

      var step = step
      change(&step, &words, &state)
      step.kind = .tool(words, state)
      return step
    }

    switch calls[call] {
    case .current(let step):
      turn.steps[step] = changed(turn.steps[step])
    case .shown(let item, let step):
      guard case .lumkin(var message) = items[item].kind else { return }

      message.steps[step] = changed(message.steps[step])
      items[item].kind = .lumkin(message)
    case nil:
      break
    }
  }

  private mutating func endTurn(running: Bool) {
    let steps = transcript.showSteps ? turn.steps : []
    let awaits = running && !(replied && !turn.said.isEmpty)
    let onlyWorks = awaits && !turn.said.contains { $0.isMessage }
    var shown = turn.said

    if onlyWorks {
      shown.insert(ThreadItem(id: "", kind: .working(turn.steps.running)), at: 0)
    } else if !steps.isEmpty {
      if let first = shown.first, case .lumkin(var message) = first.kind {
        message.steps = steps
        shown[0].kind = .lumkin(message)
      } else {
        shown.insert(ThreadItem(id: "", kind: .lumkin(Message(steps: steps))), at: 0)
      }
      shown[0].seq = turn.stepsSeq
    }
    if awaits && !onlyWorks { shown.append(ThreadItem(id: "", kind: .working(nil))) }

    let isShown = !onlyWorks && !steps.isEmpty
    for (id, call) in calls {
      if case .current(let step) = call {
        calls[id] = isShown ? .shown(item: items.count, step: step) : nil
      }
    }
    for (index, item) in shown.enumerated() {
      items.append(ThreadItem(id: "\(turn.id)-\(index)", kind: item.kind, seq: item.seq))
    }
    turn = Turn(id: items.last?.id ?? "start")
  }

  private mutating func add(_ id: String, _ kind: ThreadItem.Kind, _ seq: Int?) {
    items.append(ThreadItem(id: id, kind: kind, seq: seq))
    turn = Turn(id: id)
  }

  private mutating func onDay(_ time: Date, above id: String) {
    let day = transcript.clock.day(of: time)

    if day != self.day {
      self.day = day
      items.append(
        ThreadItem(id: "day-\(id)", kind: .day(transcript.clock.label(for: day))))
    }
  }

  private func thread(on event: ThreadEvent) -> ThreadOn? {
    transcript.threads.first {
      $0.parentEventId == event.id && ($0.replies > 0 || $0.working)
    }
  }

  private static func thought(_ words: String) -> (heading: String?, text: String) {
    let lines = words.trimmed.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
    let first = String(lines[0]).trimmed

    guard let heading = first.wholeMatch(of: /\*\*(.+)\*\*|#+\s+(.+)/) else {
      return (nil, words.trimmed)
    }
    return (
      String(heading.1 ?? heading.2 ?? "").trimmed, lines.count > 1 ? String(lines[1]).trimmed : ""
    )
  }
}

nonisolated extension ThreadItem {
  var isMessage: Bool {
    if case .lumkin = kind { true } else { false }
  }
}
