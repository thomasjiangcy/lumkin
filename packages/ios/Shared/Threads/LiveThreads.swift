import Foundation
import Observation

@Observable
final class LiveThreads {
  let main: LiveThread
  private(set) var side: LiveThread?
  private(set) var goal: Goal?
  private(set) var isUsingSide = false
  private(set) var timesRead = 0
  var showsBoth = false {
    didSet {
      if !showsBoth && side != nil { main.composer.recorder.hold() }
      markRead()
    }
  }
  var isMainCovered = false {
    didSet { markRead() }
  }

  @ObservationIgnored var hasWindow = true

  var isSeen = true {
    didSet { markRead() }
  }

  @ObservationIgnored private let server: LumkinServer
  @ObservationIgnored private let drafts: Drafts
  @ObservationIgnored private let source: FileSource
  @ObservationIgnored var isFollowed = false
  @ObservationIgnored private var left: [LiveThread] = []
  @ObservationIgnored private var replying: Set<String> = []

  init(server: LumkinServer, drafts: Drafts, source: FileSource) {
    self.source = source
    self.server = server
    self.drafts = drafts
    main = LiveThread(main: server, drafts: drafts, source: source)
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
          try await server.read(thread, after: nil).parent
        }
      guard let parent else { return }

      open(on: parent, id: thread)
      goal = Goal(id: event)
    }
  }

  func reply(_ words: String, in thread: String) async throws {
    let awake = StaysAwake()
    defer { awake.end() }
    let after = live(thread)?.latest ?? .max
    let message = SentMessage(key: UUID().uuidString, text: words, after: after)

    replying.insert(message.key)
    drafts.replies.append(KeptReply(thread: thread, message: message))
    do {
      _ = try await LumkinServer.persistently {
        try await server.say(words, key: message.key, in: thread)
      }
      drafts.replies.removeAll { $0.message.key == message.key }
      replying.remove(message.key)
    } catch {
      replying.remove(message.key)
      await takeBackReplies()
      throw error
    }
  }

  func takeBackReplies() async {
    for reply in drafts.replies where !replying.contains(reply.message.key) {
      guard let composer = try? await composer(of: reply.thread), drafts.replies.contains(reply)
      else { continue }

      composer.takeBack(reply: reply.message)
      drafts.replies.removeAll { $0 == reply }
    }
  }

  private func live(_ thread: String) -> LiveThread? {
    if thread == "main" { return main }

    let parent = main.parent(of: thread)
    return ([side] + left).compactMap(\.self).first {
      $0.id == thread || (parent != nil && $0.event == parent)
    }
  }

  private func composer(of thread: String) async throws -> Composer? {
    if let live = live(thread) { return live.composer }

    var parent = main.parent(of: thread)
    if parent == nil { parent = try await server.read(thread, after: nil).parent?.id }
    if let live = live(thread) { return live.composer }
    return parent.map { Composer(thread: $0, drafts: drafts, source: source) }
  }

  func hasRead(_ thread: String) -> Bool { thread == "main" ? main.isRead : main.hasRead(thread) }

  func refreshSide() async throws {
    guard let side else { return }

    if let event = side.event { side.join(main.thread(on: event)) }
    try await side.refresh()
  }

  func open(on parent: ThreadEvent, id: String?) {
    guard side?.event != parent.id else { return }

    leave()
    let sending = left.first { $0.event == parent.id }
    let thread =
      sending
      ?? LiveThread(on: parent, id: id, server: server, drafts: drafts, source: source)
    side = thread
    isUsingSide = false

    Task { [weak self] in
      while let self, side === thread {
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

  var inUse: LiveThread { if isUsingSide, let side { side } else { main } }

  var isBusy: Bool { !replying.isEmpty || all.contains(where: \.isBusy) }

  var hasDrafts: Bool { all.contains { !$0.composer.isEmpty } }

  var hasOpenCard: Bool {
    all.map(\.composer.shownCards).contains { $0.isOpen || $0.first != nil }
  }

  private var all: [LiveThread] { [main] + [side].compactMap(\.self) + left }

  func use(_ thread: LiveThread) { isUsingSide = thread === side }

  func record(in thread: LiveThread) async {
    guard await thread.composer.mayRecord(), thread.composer.talking.phase != .cancelled,
      shown.contains(where: { $0 === thread })
    else { return }

    await thread.composer.startRecording()
  }

  func closeCards() {
    for thread in all { thread.composer.shownCards.closeAll() }
  }

  func holdRecordings() {
    main.composer.recorder.hold()
    side?.composer.recorder.hold()
  }

  private func leave() {
    if !showsBoth { main.composer.recorder.hold() }
    side?.composer.recorder.hold()
    side?.composer.shownCards.close()
    goal = nil
    left.removeAll { !$0.isBusy }
    if let side, side.isBusy { left.append(side) }
  }

  private var shown: [LiveThread] {
    guard hasWindow else { return [] }

    let main = isMainCovered ? [] : [main]
    guard let side else { return main }

    return showsBoth ? [side] + main : [side]
  }

  func markRead() {
    guard isFollowed && isSeen else { return }

    for thread in shown where !thread.isRead {
      Task {
        await thread.markRead()
        if thread.isRead { timesRead += 1 }
      }
    }
  }
}
