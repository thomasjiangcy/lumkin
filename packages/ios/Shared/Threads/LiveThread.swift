import Foundation
import Observation

@Observable
final class LiveThread {
  enum Earlier {
    case none, available, loading, ready, failed
  }

  private static let turnsToKeep = 50
  private static let mostTurns = 75

  let event: String?
  let startsHere: Bool
  private(set) var id: String?
  private(set) var items: [ThreadItem] = []
  private(set) var earlier = Earlier.none
  private(set) var earlierChanges = 0
  private(set) var isLoaded = false
  private(set) var sent = 0
  private(set) var cards: [OpenCard] = []
  private(set) var couldNotStop = false

  let composer: Composer

  @ObservationIgnored private let server: LumkinServer
  @ObservationIgnored private var transcript = Transcript()
  @ObservationIgnored private var before: Int?
  @ObservationIgnored private var recent: Int?
  @ObservationIgnored private var page: EarlierEvents?
  @ObservationIgnored private var readUpTo = 0
  @ObservationIgnored private var sending: Task<Void, Never>?
  @ObservationIgnored private var isStopping = false

  init(main server: LumkinServer, drafts: Drafts, source: FileSource) {
    composer = Composer(thread: "main", drafts: drafts, source: source)
    self.server = server
    id = "main"
    event = nil
    startsHere = false
    composer.deliver = { [weak self] in self?.send($1, $0, again: $2) ?? [] }
  }

  init(
    on parent: ThreadEvent, id: String?, server: LumkinServer, drafts: Drafts, source: FileSource
  ) {
    composer = Composer(thread: parent.id, drafts: drafts, source: source)
    self.server = server
    self.id = id
    event = parent.id
    startsHere = id == nil
    composer.deliver = { [weak self] in self?.send($1, $0, again: $2) ?? [] }
    if startsHere {
      transcript.parent = parent
      show()
      isLoaded = true
    }
  }

  var isSending: Bool { sending != nil }

  var isBusy: Bool { isSending || composer.isBusy }

  var problem: String? {
    couldNotStop ? String(words: .Words.threadNotStopped) : composer.problem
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

  func refresh() async throws {
    guard let id else { return }

    let last = transcript.events.last?.seq
    var read = try await server.read(id, after: last)
    var startsOver = last == nil

    if read.showSteps && !transcript.showSteps && !startsOver {
      read = try await server.read(id, after: nil)
      startsOver = true
    }
    guard last == transcript.events.last?.seq else { return try await refresh() }
    Language.follow(read.language)
    KeptAppearance.follow(read.appearance)

    if startsOver {
      transcript.events = []
      transcript.letters = []
      before = read.earlier
      recent = before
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
    if isSending { composer.keep(waiting: undelivered) }
    if !composer.tried.isEmpty { composer.drop(arrived: transcript.arrived(of: composer.tried)) }
    if !isLoaded && id != "main" { transcript.newAfter = Self.firstUnread(in: read) }
    readUpTo = max(readUpTo, read.readUpTo ?? 0)
    show()
    isLoaded = true
  }

  var isRead: Bool { isLoaded && transcript.events.last?.seq ?? 0 <= readUpTo }

  func markRead() async {
    guard let id, let last = transcript.events.last?.seq, last > readUpTo else { return }

    do {
      try await server.markRead(id, upTo: last)
      readUpTo = max(readUpTo, last)
    } catch {}
  }

  func loadEarlier() async {
    guard let id, let before, earlier == .available || earlier == .failed else { return }

    earlier = .loading
    let showSteps = transcript.showSteps

    do {
      let page = try await server.readEarlier(id, before: before, showSteps: showSteps)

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
    if show() { earlierChanges += 1 }
  }

  func letGoOfEarlier() {
    moveRecent()
    guard let recent, before != recent else { return }

    page = nil
    before = recent
    earlier = .available
    transcript.events.removeAll { $0.seq < recent }
    if show() { earlierChanges += 1 }
  }

  private func moveRecent() {
    let ends = transcript.events.filter(\.endsTurn).map(\.seq)
    guard ends.count > Self.mostTurns else { return }

    let lastToGo = ends[ends.count - Self.turnsToKeep - 1]
    guard lastToGo <= transcript.newAfter ?? .max else { return }

    recent = max(recent ?? 0, lastToGo + 1)
  }

  private func send(_ text: String, _ files: [SentFile], again: [SentMessage]) -> [SentMessage] {
    let new = SentMessage(
      key: UUID().uuidString, text: text, files: files, after: transcript.events.last?.seq ?? 0)

    transcript.sent += again.isEmpty ? [new] : again
    couldNotStop = false
    sent += 1
    show()

    if sending == nil { sending = Task { await deliver() } }
    return undelivered
  }

  func stop() async {
    guard !isStopping else { return }

    isStopping = true
    couldNotStop = false
    defer { isStopping = false }
    await sending?.value
    guard composer.tried.isEmpty else { return }

    do {
      if let id { try await server.stop(id) }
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
      composer.keep(waiting: undelivered)
    }
  }

  private func deliver(_ message: SentMessage) async throws -> LumkinServer.Received {
    try await LumkinServer.persistently {
      let id = try await startedThread()
      return try await server.say(
        message.text, files: message.files, key: message.key, in: id)
    }
  }

  private func startedThread() async throws -> String {
    if let id { return id }

    let started = try await server.startThread(on: event ?? "")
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
    composer.takeBack(returned)
    show()
  }

  @discardableResult private func show() -> Bool {
    transcript.clock = Clock()
    let items = transcript.items
    guard items != self.items else { return false }

    self.items = items
    return true
  }

  func press(_ letter: Letter, _ press: Letter.Press) async throws {
    try await server.press(letter, press)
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
