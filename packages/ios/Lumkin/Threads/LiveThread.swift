import AVFoundation
import Observation

@Observable
final class LiveThread {
  enum Earlier {
    case none, available, loading, ready, failed
  }

  let event: String?
  let startsHere: Bool
  private(set) var id: String?
  private(set) var items: [ThreadItem] = []
  private(set) var earlier = Earlier.none
  private(set) var earlierShown = 0
  private(set) var isLoaded = false
  private(set) var sent = 0
  private(set) var cards: [OpenCard] = []
  private(set) var couldNotStop = false
  private var tried: [SentMessage] = []
  var draft: String {
    didSet {
      if isEmpty { tried = [] }
      if draft.isBlank { isChecking = false }
      keepDraft()
    }
  }
  private(set) var isChecking = false

  let attachments: Attachments
  let recorder = Recorder()
  let talking = Talking()

  @ObservationIgnored private let session: Session
  @ObservationIgnored private var transcript = Transcript()
  @ObservationIgnored private var before: Int?
  @ObservationIgnored private var page: EarlierEvents?
  @ObservationIgnored private var readUpTo = 0
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private var sending: Task<Void, Never>?
  @ObservationIgnored private var transcribing: Task<SentFile.Transcript, any Error>?
  @ObservationIgnored private var isStopping = false

  init(main session: Session, drafts: Drafts, source: FileSource) {
    attachments = Attachments(source: source)
    self.session = session
    self.drafts = drafts
    id = "main"
    event = nil
    startsHere = false
    draft = ""
    restoreDraft()
  }

  init(
    on parent: ThreadEvent, id: String?, session: Session, drafts: Drafts, source: FileSource
  ) {
    attachments = Attachments(source: source)
    self.session = session
    self.drafts = drafts
    self.id = id
    event = parent.id
    startsHere = id == nil
    draft = ""
    restoreDraft()
    if startsHere {
      transcript.parent = parent
      show()
      isLoaded = true
    }
  }

  var isSending: Bool { sending != nil }

  var isBusy: Bool { isSending || !attachments.isSettled || recorder.state != .idle }

  private var isEmpty: Bool { draft.isEmpty && attachments.shown.isEmpty }

  var problem: String? {
    if couldNotStop { return String(words: .Words.threadNotStopped) }
    if attachments.hasTooMany { return Attachments.tooMany }
    if !tried.isEmpty { return String(words: .Words.threadNotSent) }
    return attachments.problem
  }

  var isWorking: Bool { items.last { !$0.isLetter }?.isWorking == true }

  var latest: Int? { transcript.events.last?.seq }

  func message(_ event: String) -> ThreadEvent? {
    transcript.events.first { $0.id == event }
  }

  func thread(on event: String) -> String? {
    transcript.threads.first { $0.parentEventId == event }?.id
  }

  func parent(of thread: String) -> String? {
    transcript.threads.first { $0.id == thread }?.parentEventId
  }

  func hasRead(_ thread: String) -> Bool {
    transcript.threads.first { $0.id == thread }.map { !$0.unread } ?? false
  }

  func join(_ thread: String?) {
    if id == nil { id = thread }
  }

  private var server: LumkinServer { LumkinServer(address: session.address) }

  func refresh() async throws {
    guard let id else { return }

    let last = transcript.events.last?.seq
    var read = try await server.read(id, after: last, as: session)
    var startsOver = last == nil

    if read.showSteps && !transcript.showSteps && !startsOver {
      read = try await server.read(id, after: nil, as: session)
      startsOver = true
    }
    guard last == transcript.events.last?.seq else { return try await refresh() }
    Language.follow(read.language)

    if startsOver {
      transcript.events = []
      transcript.letters = []
      before = read.earlier
      page = nil
      earlier = before == nil ? .none : .available
    }
    let known = transcript.events.last?.seq ?? 0
    let events = transcript.events + read.events.filter { $0.seq > known }

    transcript.parent = read.parent
    transcript.showSteps = read.showSteps
    transcript.events = read.showSteps ? events : events.withoutFinishedSteps
    transcript.waiting = read.waiting
    transcript.letters = transcript.letters.latest(with: read.held.letters)
    let asked = read.asks.compactMap { $0.value?.card }
    if cards != asked { cards = asked }
    transcript.threads = read.threads
    transcript.findSent()
    if isSending { keepDraft() }
    if !tried.isEmpty { dropArrived() }
    if !isLoaded && id != "main" { transcript.newAfter = Self.firstUnread(in: read) }
    readUpTo = max(readUpTo, read.readUpTo ?? 0)
    show()
    isLoaded = true
  }

  var isRead: Bool { isLoaded && transcript.events.last?.seq ?? 0 <= readUpTo }

  func markRead() async {
    guard let id, let last = transcript.events.last?.seq, last > readUpTo else { return }

    do {
      try await server.markRead(id, upTo: last, as: session)
      readUpTo = max(readUpTo, last)
    } catch {}
  }

  func loadEarlier() async {
    guard let id, let before, earlier == .available || earlier == .failed else { return }

    earlier = .loading
    let showSteps = transcript.showSteps

    do {
      let page = try await server.readEarlier(id, before: before, showSteps: showSteps, as: session)

      guard self.before == before else { return }
      guard showSteps == transcript.showSteps else {
        earlier = .available
        return
      }
      self.page = page
      earlier = .ready
    } catch {
      if self.before == before { earlier = .failed }
    }
  }

  func showEarlier() {
    guard let page else { return }

    self.page = nil
    before = page.earlier
    earlier = before == nil ? .none : .available
    transcript.events =
      (transcript.showSteps ? page.events : page.events.withoutFinishedSteps) + transcript.events
    transcript.letters = page.held.letters.latest(with: transcript.letters)
    if show() { earlierShown += 1 }
  }

  func send() {
    let (text, files) = (draft.trimmed, attachments.files)
    guard !text.isEmpty || !files.isEmpty, attachments.canSend else { return }

    send(text, files)
    attachments.say(nil)
    draft = ""
  }

  private func send(_ text: String, _ files: [SentFile]) {

    if text == Self.joined(tried), files == tried.flatMap(\.files) {
      transcript.sent += tried
    } else {
      transcript.sent.append(
        SentMessage(
          key: UUID().uuidString, text: text, files: files,
          after: transcript.events.last?.seq ?? 0))
    }
    couldNotStop = false
    attachments.remove(files)
    sent += 1
    show()

    if sending == nil { sending = Task { await deliver() } }
  }

  func mayRecord() async -> Bool {
    guard attachments.shown.count < Attachments.most else {
      attachments.say(Attachments.tooMany)
      return false
    }
    let isAllowed = await AVAudioApplication.requestRecordPermission()

    attachments.say(isAllowed ? nil : String(words: .Words.accountAllowMicrophone))
    return isAllowed
  }

  func startRecording() async {
    do {
      try await recorder.start()
    } catch {
      attachments.say(String(words: .Words.filesNotRecorded))
    }
  }

  func stopRecording() async {
    let awake = StaysAwake()
    defer { awake.end() }
    attachments.say(nil)
    do {
      let heard = try await recorder.transcribe { [attachments] recording in
        let transcribing = Task { try await attachments.transcribe(recording) }
        self.transcribing = transcribing
        return try await transcribing.value
      }
      guard let heard else { return }
      guard let words = heard.text?.trimmed, !words.isEmpty else {
        attachments.say(
          String(words: heard.text == nil ? .Words.filesNotTranscribed : .Words.filesNoWords))
        return
      }

      let isAlone = draft.isBlank
      recorder.discard()
      draft = isAlone ? words : "\(draft)\n\n\(words)"
      isChecking = isAlone
    } catch {
      attachments.say(String(words: .Words.filesNotTranscribed))
    }
  }

  func cancelRecording() {
    transcribing?.cancel()
    recorder.discard()
    attachments.say(nil)
  }

  func sendRecording() async {
    guard attachments.canSend, attachments.shown.count < Attachments.most else { return }

    let awake = StaysAwake()
    defer { awake.end() }
    transcribing?.cancel()
    attachments.say(nil)
    let files = attachments.files
    do {
      guard let recorded = try await recorder.send(attachments.upload) else { return }
      send("", files.filter(attachments.files.contains) + [recorded])
      keepDraft()
    } catch LumkinServer.Failure.unexpected(status: 507) {
      attachments.say(String(words: .Words.filesNoRoom))
    } catch {
      attachments.say(String(words: .Words.threadNotSent))
    }
  }

  func stop() async {
    guard !isStopping else { return }

    isStopping = true
    couldNotStop = false
    defer { isStopping = false }
    await sending?.value
    guard tried.isEmpty else { return }

    do {
      if let id { try await server.stop(id, as: session) }
    } catch {
      couldNotStop = true
    }
  }

  private var undelivered: [SentMessage] {
    transcript.sent.filter { !$0.isReceived && !$0.isInThread }
  }

  private func deliver() async {
    let awake = StaysAwake()
    defer {
      awake.end()
      sending = nil
    }

    while let message = transcript.sent.first(where: { !$0.isReceived }) {
      do {
        let received = try await deliver(message)
        update(message) {
          $0.queueId = received.id
          $0.at = received.createdAt
          $0.isReceived = true
          $0.isInThread = false
        }
      } catch {
        return takeBack()
      }
      keepDraft()
    }
  }

  private func deliver(_ message: SentMessage) async throws -> LumkinServer.Received {
    try await LumkinServer.persistently {
      let id = try await startedThread()
      return try await server.say(
        message.text, files: message.files, key: message.key, in: id, as: session)
    }
  }

  private func startedThread() async throws -> String {
    if let id { return id }

    let started = try await server.startThread(on: event ?? "", as: session)
    id = started
    return started
  }

  private func update(_ message: SentMessage, _ change: (inout SentMessage) -> Void) {
    guard let index = transcript.sent.firstIndex(where: { $0.key == message.key }) else { return }

    change(&transcript.sent[index])
    transcript.findSent()
    show()
  }

  private func takeBack() {
    let returned = undelivered
    transcript.sent.removeAll { !$0.isReceived }
    tried = returned
    attachments.giveBack(returned.flatMap(\.files))
    draft = Self.joined(returned, draft)
    isChecking = false
    show()
  }

  private func dropArrived() {
    let arrived = transcript.arrived(of: tried)
    let missing = tried.filter { !arrived.contains($0.key) }
    guard missing.count < tried.count else { return }

    attachments.remove(tried.filter { arrived.contains($0.key) }.flatMap(\.files))
    let returned = Self.joined(tried)
    tried = missing
    if draft == returned {
      draft = Self.joined(missing)
    } else if draft.hasPrefix(returned + "\n\n") {
      draft = Self.joined(missing, String(draft.dropFirst(returned.count + 2)))
    } else {
      keepDraft()
    }
  }

  private func restoreDraft() {
    let kept = drafts.read(draftName)

    attachments.giveBack(kept.files)
    attachments.changed = { [weak self] in self?.attachmentsChanged() }
    tried = kept.tried
    draft = kept.text
  }

  private func keepDraft() {
    let waiting = undelivered
    drafts.save(
      Draft(
        text: Self.joined(waiting, draft), files: waiting.flatMap(\.files) + attachments.files,
        tried: waiting + tried), for: draftName)
  }

  private func attachmentsChanged() {
    if isEmpty { tried = [] }
    keepDraft()
  }

  private var draftName: String { event ?? "main" }

  private static func joined(_ messages: [SentMessage], _ draft: String = "") -> String {
    (messages.map(\.text) + [draft]).filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  @discardableResult private func show() -> Bool {
    transcript.clock = Clock()
    let items = transcript.items
    guard items != self.items else { return false }

    self.items = items
    return true
  }

  func press(_ letter: Letter, _ press: Letter.Press) async throws {
    try await server.press(letter, press, as: session)
  }

  private static func firstUnread(in read: ThreadRead) -> Int? {
    let readUpTo = read.readUpTo ?? 0
    let hasUnread = read.events.contains { event in
      guard event.seq > readUpTo else { return false }

      return switch event.what {
      case .sent: true
      case .responded(let responded): responded.isReply
      default: false
      }
    }
    return hasUnread ? readUpTo : nil
  }
}

nonisolated extension [Known<Letter>]? {
  fileprivate var letters: [Letter] { self?.compactMap(\.value) ?? [] }
}
