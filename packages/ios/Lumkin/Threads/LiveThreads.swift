import Observation

@Observable
final class LiveThreads {
  enum Connection {
    case connecting, connected, lost
  }

  let main: LiveThread
  private(set) var side: LiveThread?
  private(set) var connection = Connection.connecting

  @ObservationIgnored private let session: Session
  @ObservationIgnored private var followers = 0

  init(session: Session) {
    self.session = session
    main = LiveThread("main", session: session)
  }

  func open(_ id: String) {
    guard side?.id != id else { return }

    let thread = LiveThread(id, session: session)
    side = thread

    Task {
      while side === thread, !thread.isLoaded {
        do {
          try await thread.refresh()
          markRead(thread)
        } catch {
          try? await Task.sleep(for: .seconds(2))
        }
      }
    }
  }

  func close() {
    side = nil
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
    try await main.refresh()
    if let side {
      try await side.refresh()
      markRead(side)
    }
  }

  private func markRead(_ thread: LiveThread) {
    if side === thread, followers > 0 { Task { await thread.markRead() } }
  }
}
