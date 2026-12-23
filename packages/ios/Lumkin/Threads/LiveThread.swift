import Observation

@Observable
final class LiveThread {
  enum Earlier {
    case none, available, loading, ready, failed
  }

  let id: String
  private(set) var items: [ThreadItem] = []
  private(set) var earlier = Earlier.none
  private(set) var earlierShown = 0
  private(set) var isLoaded = false

  @ObservationIgnored private let session: Session
  @ObservationIgnored private var transcript = Transcript()
  @ObservationIgnored private var before: Int?
  @ObservationIgnored private var page: EarlierEvents?
  @ObservationIgnored private var readUpTo = 0

  init(_ id: String, session: Session) {
    self.id = id
    self.session = session
  }

  private var server: LumkinServer { LumkinServer(address: session.address) }

  func refresh() async throws {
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
    if !isLoaded && id != "main" { transcript.newAfter = Self.firstUnread(in: read) }
    readUpTo = max(readUpTo, read.readUpTo ?? 0)
    show()
    isLoaded = true
  }

  func markRead() async {
    guard id != "main", let last = transcript.events.last?.seq, last > readUpTo else { return }

    do {
      try await server.markRead(id, upTo: last, as: session)
      readUpTo = max(readUpTo, last)
    } catch {}
  }

  func loadEarlier() async {
    guard let before, earlier == .available || earlier == .failed else { return }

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
