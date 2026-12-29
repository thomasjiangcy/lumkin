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
  private(set) var nooks: [Nook] = []
  private(set) var release: ReleaseNotice?
  private(set) var updatedTo: String?
  private(set) var goal: Goal?
  private(set) var changes = 0
  var showsBoth = false {
    didSet {
      if !showsBoth && side != nil { main.recorder.hold() }
      markRead()
    }
  }
  var isMainCovered = false {
    didSet { markRead() }
  }

  @ObservationIgnored private let session: Session
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private let source: FileSource
  @ObservationIgnored private var followers = 0
  @ObservationIgnored private var seen: Int?
  @ObservationIgnored private var left: [LiveThread] = []

  init(session: Session, drafts: Drafts, source: FileSource) {
    self.source = source
    self.session = session
    self.drafts = drafts
    main = LiveThread(main: session, drafts: drafts, source: source)
  }

  var hasModel: Bool? { services?.contains(where: \.isModel) }

  var hasSeveralEmails: Bool { (services ?? []).count { $0.kind == "google" } > 1 }

  func broken(in thread: LiveThread) -> [OpenCard] {
    services?.broken(inMain: thread === main) ?? []
  }

  func open(on event: String) {
    guard let parent = main.message(event) else { return }

    open(on: parent, id: main.thread(on: event))
  }

  func open(_ place: Notice.Place) async throws {
    switch place {
    case .signIn(let id):
      close()
      goal = Goal(id: id)
    case .message("main", let event):
      close()
      goal = Goal(id: event)
    case .message(let thread, let event):
      let known = main.parent(of: thread).flatMap(main.message)
      let parent =
        if let known { known } else {
          try await LumkinServer(address: session.address)
            .read(thread, after: nil, as: session).parent
        }
      guard let parent else { return }

      open(on: parent, id: thread)
      goal = Goal(id: event)
    }
  }

  func hasSeen(_ place: Notice.Place) -> Bool {
    switch place {
    case .signIn(let id): changes > 0 && !newSignIns.contains { $0.id == id }
    case .message("main", _): main.isRead
    case .message(let thread, _): main.hasRead(thread)
    }
  }

  private func open(on parent: ThreadEvent, id: String?) {
    guard side?.event != parent.id else { return }

    leave()
    let sending = left.first { $0.event == parent.id }
    let thread =
      sending
      ?? LiveThread(on: parent, id: id, session: session, drafts: drafts, source: source)
    side = thread

    Task {
      while side === thread {
        do {
          try await thread.refresh()
          return markRead()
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
    markRead()
  }

  func record(in thread: LiveThread) async {
    guard await thread.mayRecord(), thread.talking.phase != .cancelled,
      shown.contains(where: { $0 === thread })
    else { return }

    await thread.startRecording()
  }

  func holdRecordings() {
    main.recorder.hold()
    side?.recorder.hold()
  }

  private func leave() {
    holdRecordings()
    goal = nil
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
    async let nooks = lumkin.nooks(as: session)
    async let release = lumkin.release(as: session)
    try await main.refresh()
    self.services = try await services
    if let side {
      if let event = side.event { side.join(main.thread(on: event)) }
      try await side.refresh()
    }
    self.newSignIns = try await newSignIns
    self.nooks = (try? await nooks) ?? self.nooks
    do { show(try await release) } catch {}
    markRead()
    changes += 1
  }

  private func show(_ notice: ReleaseNotice?) {
    if notice == nil, let release, release.step == .updating {
      updatedTo = release.version
    } else if notice != nil || seen != main.latest {
      updatedTo = nil
    }
    seen = main.latest
    release = notice
  }

  private var shown: [LiveThread] {
    let main = isMainCovered ? [] : [main]
    guard let side else { return main }

    return showsBoth ? [side] + main : [side]
  }

  private func markRead() {
    guard followers > 0 else { return }

    for thread in shown where !thread.isRead {
      Task {
        await thread.markRead()
        if thread.isRead { changes += 1 }
      }
    }
  }
}
