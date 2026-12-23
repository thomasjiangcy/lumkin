import Observation

@Observable
final class LiveThreads {
  enum Connection {
    case connecting, connected, lost
  }

  let main: LiveThread
  private(set) var side: LiveThread?
  private(set) var connection = Connection.connecting
  private(set) var services: [Service]?
  private(set) var newSignIns: [NewSignIn] = []

  @ObservationIgnored private let session: Session
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private let source: FileSource
  @ObservationIgnored private var followers = 0
  @ObservationIgnored private var left: [LiveThread] = []

  init(session: Session, drafts: Drafts, source: FileSource) {
    self.source = source
    self.session = session
    self.drafts = drafts
    main = LiveThread(main: session, drafts: drafts, source: source)
  }

  var hasModel: Bool? { services?.contains(where: \.isModel) }

  func broken(in thread: LiveThread) -> [OpenCard] {
    services?.broken(inMain: thread === main) ?? []
  }

  func open(on event: String) {
    guard side?.event != event, let parent = main.message(event) else { return }

    leave()
    let sending = left.first { $0.event == event }
    let thread =
      sending
      ?? LiveThread(
        on: parent, id: main.thread(on: event), session: session, drafts: drafts,
        source: source)
    side = thread

    Task {
      while side === thread {
        do {
          try await thread.refresh()
          return markRead(thread)
        } catch LumkinServer.Failure.signedOut {
          return
        } catch {
          try? await Task.sleep(for: .seconds(2))
        }
      }
    }
  }

  func close() {
    leave()
    side = nil
  }

  private func leave() {
    left.removeAll { !$0.isBusy }
    if let side, side.isBusy { left.append(side) }
  }

  func follow() async throws {
    followers += 1
    defer { followers -= 1 }

    let soonest = Duration.milliseconds(100)
    var wait = soonest

    while true {
      var answered = false
      let slow = Task {
        try await Task.sleep(for: .seconds(5))
        if !Task.isCancelled { connection = .lost }
      }
      defer { slow.cancel() }

      do {
        for try await _ in try await LumkinServer(address: session.address).updates(as: session) {
          try await refresh()
          slow.cancel()
          answered = true
          wait = soonest
          connection = .connected
        }
      } catch LumkinServer.Failure.signedOut {
        throw LumkinServer.Failure.signedOut
      } catch {
        try Task.checkCancellation()
      }

      if !answered { connection = .lost }
      try await Task.sleep(for: wait)
      wait = min(wait * 2, .seconds(2))
    }
  }

  private func refresh() async throws {
    let lumkin = LumkinServer(address: session.address)
    async let services = lumkin.services(as: session)
    async let newSignIns = lumkin.newSignIns(as: session)
    try await main.refresh()
    self.services = try await services
    if let side {
      if let event = side.event { side.join(main.thread(on: event)) }
      try await side.refresh()
      markRead(side)
    }
    self.newSignIns = try await newSignIns
  }

  private func markRead(_ thread: LiveThread) {
    if side === thread, followers > 0 { Task { await thread.markRead() } }
  }
}
