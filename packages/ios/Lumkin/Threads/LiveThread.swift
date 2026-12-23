import Foundation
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
  private(set) var couldNotStop = false
  private var tried: [SentMessage] = []
  var draft: String {
    didSet {
      if draft.isEmpty { tried = [] }
      keepDraft()
    }
  }

  @ObservationIgnored private let session: Session
  @ObservationIgnored private var transcript = Transcript()
  @ObservationIgnored private var before: Int?
  @ObservationIgnored private var page: EarlierEvents?
  @ObservationIgnored private var readUpTo = 0
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private var sending: Task<Void, Never>?
  @ObservationIgnored private var isStopping = false

  init(main session: Session, drafts: Drafts) {
    self.session = session
    self.drafts = drafts
    id = "main"
    event = nil
    startsHere = false
    draft = ""
    restoreDraft()
  }

  init(on parent: ThreadEvent, id: String?, session: Session, drafts: Drafts) {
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

  var problem: String? {
    if couldNotStop { return "That didn't stop Lumkin. Check your connection, and try again." }
    return tried.isEmpty ? nil : "That didn't send. Check your connection, and try again."
  }

  var isWorking: Bool { items.last?.isWorking == true }

  func message(_ event: String) -> ThreadEvent? {
    transcript.events.first { $0.id == event }
  }

  func thread(on event: String) -> String? {
    transcript.threads.first { $0.parentEventId == event }?.id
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

    if startsOver {
      transcript.events = []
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
    transcript.threads = read.threads
    transcript.findSent()
    if isSending { keepDraft() }
    if !tried.isEmpty { dropArrived() }
    if !isLoaded && id != "main" { transcript.newAfter = Self.firstUnread(in: read) }
    readUpTo = max(readUpTo, read.readUpTo ?? 0)
    show()
    isLoaded = true
  }

  func markRead() async {
    guard let id, id != "main", let last = transcript.events.last?.seq, last > readUpTo else {
      return
    }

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
    if show() { earlierShown += 1 }
  }

  func send() {
    let text = draft.trimmed
    guard !text.isEmpty else { return }

    if text == Self.joined(tried) {
      transcript.sent += tried
    } else {
      transcript.sent.append(
        SentMessage(
          key: UUID().uuidString, text: text, after: transcript.events.last?.seq ?? 0))
    }
    couldNotStop = false
    draft = ""
    sent += 1
    show()

    if sending == nil { sending = Task { await deliver() } }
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
    var triesLeft = 2

    while true {
      do {
        let id = try await startedThread()
        return try await server.say(message.text, key: message.key, in: id, as: session)
      } catch LumkinServer.Failure.signedOut {
        throw LumkinServer.Failure.signedOut
      } catch {
        guard triesLeft > 0 else { throw error }

        triesLeft -= 1
        try await Task.sleep(for: .seconds(1))
      }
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
    draft = Self.joined(returned, draft)
    show()
  }

  private func dropArrived() {
    let arrived = transcript.arrived(of: tried)
    let missing = tried.filter { !arrived.contains($0.key) }
    guard missing.count < tried.count else { return }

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

    tried = kept.tried
    draft = kept.text
  }

  private func keepDraft() {
    let waiting = undelivered
    drafts.save(
      Draft(text: Self.joined(waiting, draft), tried: waiting + tried), for: draftName)
  }

  private var draftName: String { event ?? "main" }

  private static func joined(_ messages: [SentMessage], _ draft: String = "") -> String {
    (messages.map(\.text) + (draft.isEmpty ? [] : [draft])).joined(separator: "\n\n")
  }

  @discardableResult private func show() -> Bool {
    transcript.clock = Clock()
    let items = transcript.items
    guard items != self.items else { return false }

    self.items = items
    return true
  }

  private static func firstUnread(in read: ThreadRead) -> Int? {
    let readUpTo = read.readUpTo ?? 0
    let hasUnread = read.events.contains { event in
      guard event.seq > readUpTo else { return false }

      return switch event.what {
      case .sent: true
      case .responded(let responded): responded.stopReason == "stop"
      default: false
      }
    }
    return hasUnread ? readUpTo : nil
  }
}
