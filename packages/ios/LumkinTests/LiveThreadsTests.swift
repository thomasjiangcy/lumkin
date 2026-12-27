import Foundation
import Testing

@testable import Lumkin

extension LiveThread {
  var said: [String] {
    items.compactMap { item in
      switch item.kind {
      case .you(let message), .lumkin(let message): message.text
      case .new: "New"
      default: nil
      }
    }
  }

  var thread: ThreadOn? {
    items.compactMap { item in
      if case .lumkin(let message) = item.kind { message.thread } else { nil }
    }.last
  }
}

extension Drafts {
  static func some() throws -> Drafts {
    Drafts(store: try #require(UserDefaults(suiteName: "test-\(UUID().uuidString)")))
  }
}

func following(
  as session: Session, drafts: Drafts? = nil, _ use: (LiveThreads) async throws -> Void
) async throws {
  let threads = LiveThreads(session: session, drafts: try drafts ?? .some())
  let following = Task { try await threads.follow() }
  defer { following.cancel() }

  try await until("The main thread loads") { threads.main.isLoaded }
  try await use(threads)
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct LiveThreadsTests {
  @Test func showsWhatIsSaidElsewhereAsItHappens() async throws {
    try await following(as: RealLumkin.session()) { threads in
      #expect(threads.connection == .connected)
      #expect(Language.chosen == "en")
      #expect(!threads.main.said.contains("New"))
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") {
        threads.main.said.suffix(2) == ["What's on today?", "Nothing is planned."]
      }
    }
  }

  @Test func followsAThreadAndMarksItRead() async throws {
    let session = try await RealLumkin.session()

    try await following(as: session) { threads in
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") { threads.main.said.last == "Nothing is planned." }
      let read = try await LumkinServer(address: session.address).read(
        "main", after: nil, as: session)
      let reply = try #require(
        read.events.last { if case .responded = $0.what { true } else { false } })
      let started = try await LumkinServer(address: session.address)
        .startThread(on: reply.id, as: session)

      try await RealLumkin.say("And tomorrow?", in: started)
      try await until("Its line shows the reply") {
        threads.main.thread?.latest == "Dentist at eleven."
      }
      #expect(threads.main.thread?.unread == true)

      threads.open(on: reply.id)
      threads.close()
      try await Task.sleep(for: .seconds(1))
      let closed = try await LumkinServer(address: session.address).read(
        "main", after: nil, as: session)
      #expect(closed.threads.first { $0.id == started }?.unread == true)

      threads.open(on: reply.id)
      try await until("The thread shows") {
        threads.side?.said
          == ["Nothing is planned.", "And tomorrow?", "New", "Dentist at eleven."]
          || threads.side?.said
            == ["Nothing is planned.", "New", "And tomorrow?", "Dentist at eleven."]
      }
      try await until("It's read") { threads.main.thread?.unread == false }

      try await RealLumkin.say("What's on today?", in: started)
      try await until("The next reply shows") {
        threads.side?.said.last == "Nothing is planned."
      }
    }
  }

  @Test func loadsEarlierMessages() async throws {
    let session = try await RealLumkin.session()

    try await following(as: session) { threads in
      for turn in 1...51 {
        try await RealLumkin.say("Turn \(turn)")
        try await until("Turn \(turn) is answered") {
          threads.main.said.suffix(2) == ["Turn \(turn)", "Ready when you are."]
        }
      }
    }
    try await following(as: session) { threads in
      let shown = threads.main.items.map(\.id)
      #expect(threads.main.earlier == .available)

      await threads.main.loadEarlier()
      #expect(threads.main.earlier == .ready)
      #expect(threads.main.items.map(\.id) == shown)

      threads.main.showEarlier()
      #expect(threads.main.said.contains("Turn 1"))
      #expect(threads.main.items.count > shown.count)
      #expect(Set(threads.main.items.map(\.id)).count == threads.main.items.count)
    }
  }

  @Test func stopsOnceSignedOut() async throws {
    let session = try await RealLumkin.session()
    let threads = LiveThreads(session: session, drafts: try .some())
    let following = Task { try await threads.follow() }

    try await until("The main thread loads") { threads.main.isLoaded }
    try await LumkinServer(address: session.address).end(session)
    await #expect {
      try await following.value
    } throws: { error in
      guard case LumkinServer.Failure.signedOut = error else { return false }
      return true
    }
  }

  @Test func saysWhenLumkinCannotBeReached() async throws {
    let nowhere = try #require(ServerAddress("http://localhost:9"))
    let threads = LiveThreads(
      session: Session(address: nowhere, token: "none"), drafts: try .some())
    let following = Task { try await threads.follow() }
    defer { following.cancel() }

    try await until("It's lost") { threads.connection == .lost }
    #expect(!threads.main.isLoaded)
  }
}
