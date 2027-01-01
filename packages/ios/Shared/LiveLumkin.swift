import Observation

@Observable
final class LiveLumkin {
  enum Connection {
    case connecting, connected, lost
  }

  let threads: LiveThreads
  private(set) var connection = Connection.connecting
  private(set) var services: [Service]?
  private(set) var newSignIns: [NewSignIn] = []
  private(set) var nooks: [Nook] = []
  private(set) var release: ReleaseNotice?
  private(set) var updatedTo: String?
  private(set) var timesReached = 0
  private var refreshed = 0

  @ObservationIgnored private let server: LumkinServer
  @ObservationIgnored private var followers = 0
  @ObservationIgnored private var seen: Int?

  init(server: LumkinServer, drafts: Drafts, source: FileSource) {
    self.server = server
    threads = LiveThreads(server: server, drafts: drafts, source: source)
  }

  var hasModel: Bool? { services?.contains(where: \.isModel) }

  var hasSeveralEmails: Bool { (services ?? []).count { $0.kind == "google" } > 1 }

  var changes: Int { refreshed + threads.timesRead }

  func broken(in thread: LiveThread) -> [OpenCard] {
    services?.broken(inMain: thread === threads.main) ?? []
  }

  func hasSeen(_ place: Notice.Place) -> Bool {
    switch place {
    case .signIn(let id): refreshed > 0 && !newSignIns.contains { $0.id == id }
    case .message(let thread, _): threads.hasRead(thread)
    }
  }

  func follow() async throws {
    followers += 1
    threads.isFollowed = true
    defer {
      followers -= 1
      threads.isFollowed = followers > 0
    }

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
        let updates = try await server.updates()
        timesReached += 1
        for try await _ in updates {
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
    async let services = server.services()
    async let newSignIns = server.newSignIns()
    async let nooks = server.nooks()
    async let release = server.release()
    try await threads.main.refresh()
    self.services = try await services
    try await threads.refreshSide()
    await threads.takeBackReplies()
    self.newSignIns = try await newSignIns
    self.nooks = (try? await nooks) ?? self.nooks
    do { show(try await release) } catch {}
    threads.markRead()
    refreshed += 1
  }

  private func show(_ notice: ReleaseNotice?) {
    let latest = threads.main.latest

    if notice == nil, let release, release.step == .updating {
      updatedTo = release.version
    } else if notice != nil || seen != latest {
      updatedTo = nil
    }
    seen = latest
    release = notice
  }
}
