import Foundation
import Observation

@Observable
final class LiveThreads {
  let main: LiveThread
  private(set) var side: LiveThread?
  private(set) var goal: Goal?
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

    do {
      let key = UUID().uuidString
      _ = try await LumkinServer.persistently {
        try await server.say(words, key: key, in: thread)
      }
    } catch {
      keep(words, for: thread)
      throw error
    }
  }

  private func keep(_ words: String, for thread: String) {
    let parent = main.parent(of: thread)
    let open =
      thread == "main"
      ? main
      : ([side] + left).compactMap(\.self).first {
        $0.event == parent
      }

    if let open {
      open.composer.draft = Self.joined(open.composer.draft, words)
    } else if let parent {
      var draft = drafts.read(parent)
      draft.text = Self.joined(draft.text, words)
      drafts.save(draft, for: parent)
    }
  }

  private static func joined(_ draft: String, _ words: String) -> String {
    draft.isBlank ? words : "\(draft)\n\n\(words)"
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

  func record(in thread: LiveThread) async {
    guard await thread.composer.mayRecord(), thread.composer.talking.phase != .cancelled,
      shown.contains(where: { $0 === thread })
    else { return }

    await thread.composer.startRecording()
  }

  func holdRecordings() {
    main.composer.recorder.hold()
    side?.composer.recorder.hold()
  }

  private func leave() {
    if !showsBoth { main.composer.recorder.hold() }
    side?.composer.recorder.hold()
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
