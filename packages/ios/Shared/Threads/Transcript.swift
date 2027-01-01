import Foundation

nonisolated struct Transcript {
  var parent: ThreadEvent?
  var events: [ThreadEvent] = []
  var waiting: [ThreadRead.Waiting] = []
  var threads: [ThreadOn] = []
  var letters: [Letter] = []
  var sent: [SentMessage] = []
  var showSteps = false
  var newAfter: Int?
  var clock = Clock()
  let kept = KeptWords()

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
  private var asked: [[ContentPart]] = []
  private var calls: [String: Call] = [:]
  private var called: [String: ToolWords] = [:]
  private var running: [String] = []
  private var passed: [String: Step] = [:]

  private struct Turn {
    let id: String
    var shownBefore = 0
    var steps: [Step] = []
    var stepsSeq: Int?
    var said: [ThreadItem] = []
    var letters: [ThreadItem] = []
    var saidBefore = 0
  }

  private enum Call {
    case current
    case shown(item: Int)
  }

  init(transcript: Transcript) {
    self.transcript = transcript
  }

  mutating func tell(about event: ThreadEvent) {
    switch event.what {
    case .input(let input):
      failure = nil
      if input.authorName == nil && input.automationId == nil { asked.append(input.content) }
      you(input.queueId, input.content, at: input.receivedAt, on: event)
    case .responded(let responded):
      failure = responded.error
      replied = responded.isReply
      if responded.stopReason != "error" { say(responded.content, in: event) }
    case .toolStarted(let started):
      running.append(started.toolCallId)
      update(started.toolCallId) { $0 = .running }
    case .toolFinished(let finished):
      running.removeAll { $0 == finished.toolCallId }
      catchUp(finished.toolCallId, event.seq)
      replied = false
      change(finished.toolCallId) { step, _, state in
        step.pages = finished.pages
        step.file = finished.file.map { TouchedFile($0, in: event) }
        state =
          finished.stopped == true
          ? .stopped
          : finished.skipped == true
            ? .skipped : finished.asked == true ? .waiting : finished.isError ? .failed : .done
      }
      if let files = finished.sent {
        endTurn(isLast: false)
        add("files-\(event.id)", .lumkin(Message(files: files, at: event.createdAt)), event.seq)
      }
      if let letter = finished.held.flatMap({ letter($0, in: event) }) {
        turn.letters.append(letter)
      }
    case .answered(let answered):
      tell(answered, in: event)
    case .sent(let sent):
      endTurn(isLast: false)
      onDay(event.createdAt, above: event.id)
      if let card = sent.card {
        if let letter = letter(card.id, in: event) { add(letter) }
        break
      }
      let name = sent.event?.title ?? sent.name ?? String(words: .Words.threadReminder)
      let message = Message(
        from: sent.automationId == nil ? nil : name,
        files: sent.content.files,
        text: sent.content.text,
        about: sent.event.map { transcript.clock.words(for: $0, sentAt: event.createdAt) },
        thread: thread(on: event), event: event.id, at: event.createdAt)
      add("sent-\(event.id)", .lumkin(message), event.seq, event: event.id)
    case .runFailed(let failed):
      endTurn(isLast: false)
      onDay(event.createdAt, above: event.id)
      add(
        "failed-\(event.id)",
        .failed(FailureWords(run: failed.name, failed.error, transcript.clock)), event.seq,
        event: event.id)
    case .turnFinished(let finished):
      working = false
      running = []
      if finished.reason == "failed" {
        turn.said.append(
          ThreadItem(
            id: "failed-\(event.id)", kind: .failed(FailureWords(failure, transcript.clock)),
            seq: event.seq, event: event.id, refused: refused))
      }
      if finished.reason == "stopped" {
        turn.said.append(ThreadItem(id: "stopped-\(event.id)", kind: .stopped, seq: event.seq))
      }
      asked = []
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

    passRunning()
    endTurn(isLast: false)
    if let failed = items.lastIndex(where: { $0.refused != nil }) { items[failed].refused = nil }
    onDay(time, above: id)
    add("you-\(id)", .you(message), nil)
    working = true
    replied = false
  }

  private var refused: Asked? {
    let text = asked.map(\.text).filter { !$0.isBlank }.joined(separator: "\n\n")
    let files = asked.flatMap(\.files).filter { $0.hash != nil }
    guard failure?.reason == "ContentPolicyError", !text.isEmpty || !files.isEmpty else {
      return nil
    }
    return Asked(text: text, files: files)
  }

  mutating func keepParent() {
    endTurn(isLast: false)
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
    endTurn(isLast: working)
    items.removeAll { $0.kind == .lumkin(Message()) }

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
        let id = "thought-\(event.id)-\(index)"
        step(id, transcript.kept.thought(id) { Self.thought(words) }, event.seq)
      case .toolCall(let id, let name, let arguments) where part.isStep:
        let words = transcript.kept.tool("\(event.id)-\(index)") {
          ToolWords(for: name, arguments)
        }
        called[id] = words
        calls[id] = .current
        step(
          Self.stepID(id), .tool(words, .asked), event.seq,
          about: Step.Subject(of: name, arguments))
      case .text(let text) where !text.isBlank:
        let isLast = !parts[(index + 1)...].contains(where: \.isWords)
        turn.said.append(
          ThreadItem(
            id: "said-\(event.id)-\(parts.count - index)",
            kind: .lumkin(
              Message(
                text: text, thread: isLast ? thread(on: event) : nil,
                event: isLast && replied ? event.id : nil, at: event.createdAt)),
            seq: event.seq, event: event.id))
      default:
        break
      }
    }
  }

  private static func stepID(_ call: String) -> String { "tool-\(call)" }

  private mutating func step(
    _ id: String, _ kind: Step.Kind, _ seq: Int, about subject: Step.Subject? = nil
  ) {
    add(Step(id: id, kind: kind, subject: subject), seq)
  }

  private mutating func add(_ step: Step, _ seq: Int) {
    turn.saidBefore = turn.said.count
    turn.steps.append(step)
    turn.stepsSeq = turn.stepsSeq ?? seq
  }

  private mutating func passRunning() {
    for call in running {
      var step: Step?
      change(call) { steps, index in step = steps.remove(at: index) }
      if let step { passed[call] = step }
    }
  }

  private mutating func catchUp(_ call: String, _ seq: Int) {
    guard let step = passed.removeValue(forKey: call) else { return }

    if replied {
      let (id, shownBefore, letters) = (turn.id, turn.shownBefore, turn.letters.count)
      let before = items.count
      endTurn(isLast: false)
      turn = Turn(id: id, shownBefore: shownBefore + items.count - before - letters)
    }
    add(step, seq)
    calls[call] = .current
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
      endTurn(isLast: false)
      add("answered-\(event.id)", .connected(did.uppercasedFirst), nil)
    }
  }

  private mutating func update(_ call: String, _ update: (inout Step.State) -> Void) {
    change(call) { _, _, state in update(&state) }
  }

  private mutating func change(
    _ call: String, _ change: (inout Step, inout ToolWords, inout Step.State) -> Void
  ) {
    self.change(call) { steps, index in
      guard case .tool(var words, var state) = steps[index].kind else { return }

      change(&steps[index], &words, &state)
      steps[index].kind = .tool(words, state)
    }
  }

  private mutating func change(_ call: String, _ change: (inout [Step], Int) -> Void) {
    func changed(_ steps: [Step]) -> [Step] {
      var steps = steps
      if let index = steps.firstIndex(where: { $0.id == Self.stepID(call) }) {
        change(&steps, index)
      }
      return steps
    }

    switch calls[call] {
    case .current:
      turn.steps = changed(turn.steps)
    case .shown(let item):
      guard case .lumkin(var message) = items[item].kind else { return }

      message.steps = changed(message.steps)
      items[item].kind = .lumkin(message)
    case nil:
      break
    }
  }

  private mutating func endTurn(isLast: Bool) {
    let steps = transcript.showSteps ? turn.steps : []
    let answered = replied && !turn.said.isEmpty
    let awaits = isLast && !answered
    let doing = isLast && answered ? running.last.flatMap { called[$0] } : nil
    let onlyWorks = awaits && !turn.said[turn.saidBefore...].contains(where: \.isMessage)
    let after = turn.saidBefore
    var shown = turn.said

    if onlyWorks {
      shown.insert(ThreadItem(id: "", kind: .working(turn.steps.running)), at: after)
    } else if !steps.isEmpty {
      if after < shown.count, case .lumkin(var message) = shown[after].kind {
        message.steps = steps
        shown[after].kind = .lumkin(message)
      } else {
        shown.insert(ThreadItem(id: "", kind: .lumkin(Message(steps: steps))), at: after)
      }
      shown[after].seq = turn.stepsSeq
    }
    if awaits && !onlyWorks || doing != nil {
      shown.append(ThreadItem(id: "", kind: .working(doing)))
    }

    let isShown = !onlyWorks && !steps.isEmpty
    for (id, call) in calls {
      if case .current = call {
        calls[id] = isShown ? .shown(item: items.count + after) : nil
      }
    }
    let told = shown.enumerated().map { index, item in
      ThreadItem(
        id: "\(turn.id)-\(turn.shownBefore + index)", kind: item.kind, seq: item.seq,
        event: item.event,
        refused: item.refused)
    }
    let above = (told.lastIndex { $0.isMessage || $0.isWorking } ?? -1) + 1
    items += told[..<above] + turn.letters + told[above...]
    turn = Turn(id: items.last?.id ?? "start")
  }

  private mutating func add(
    _ id: String, _ kind: ThreadItem.Kind, _ seq: Int?, event: String? = nil
  ) {
    add(ThreadItem(id: id, kind: kind, seq: seq, event: event))
  }

  private mutating func add(_ item: ThreadItem) {
    items.append(item)
    turn = Turn(id: item.id)
  }

  private func letter(_ id: String, in event: ThreadEvent) -> ThreadItem? {
    transcript.letters.first { $0.id == id }.map { letter in
      let before = transcript.letters.first { $0.replacedBy == id }

      return ThreadItem(
        id: "letter-\(id)", kind: .letter(letter, since: before), seq: event.seq, event: event.id)
    }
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

  private static func thought(_ words: String) -> Step.Kind {
    let lines = words.trimmed.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
    let first = String(lines[0]).trimmed

    guard let heading = first.wholeMatch(of: /\*\*(.+)\*\*|#+\s+(.+)/) else {
      return .thought(heading: nil, text: words.trimmed)
    }
    return .thought(
      heading: String(heading.1 ?? heading.2 ?? "").trimmed,
      text: lines.count > 1 ? String(lines[1]).trimmed : "")
  }
}

nonisolated extension ThreadItem {
  var isMessage: Bool {
    if case .lumkin = kind { true } else { false }
  }
}
