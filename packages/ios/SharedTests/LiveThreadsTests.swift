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
  on server: LumkinServer, drafts: Drafts? = nil, _ use: (LiveLumkin) async throws -> Void
) async throws {
  let lumkin = LiveLumkin(server: server, drafts: try drafts ?? .some())
  let following = Task { try await lumkin.follow() }
  defer { following.cancel() }

  try await until("The main thread loads") { lumkin.threads.main.isLoaded }
  try await use(lumkin)
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct LiveThreadsTests {
  @Test func showsWhatIsSaidElsewhereAsItHappens() async throws {
    try await following(on: RealLumkin.connected()) { lumkin in
      try await until("It's connected") { lumkin.connection == .connected }
      #expect(Language.chosen == "en")
      #expect(!lumkin.threads.main.said.contains("New"))
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") {
        lumkin.threads.main.said.suffix(2) == ["What's on today?", "Nothing is planned."]
      }
    }
  }

  @Test func followsAThreadAndMarksItRead() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      let read = try await server.read("main", after: nil)
      let reply = try #require(
        read.events.last { if case .responded = $0.what { true } else { false } })
      let started = try await server.startThread(on: reply.id)

      try await RealLumkin.say("And tomorrow?", in: started)
      try await until("Its line shows the reply") {
        lumkin.threads.main.thread?.latest == "Dentist at eleven."
      }
      #expect(lumkin.threads.main.thread?.unread == true)

      lumkin.threads.open(on: reply.id)
      lumkin.threads.close()
      try await Task.sleep(for: .seconds(1))
      let closed = try await server.read("main", after: nil)
      #expect(closed.threads.first { $0.id == started }?.unread == true)

      lumkin.threads.open(on: reply.id)
      try await until("The thread shows") {
        lumkin.threads.side?.said
          == ["Nothing is planned.", "And tomorrow?", "New", "Dentist at eleven."]
          || lumkin.threads.side?.said
            == ["Nothing is planned.", "New", "And tomorrow?", "Dentist at eleven."]
      }
      try await until("It's read") { lumkin.threads.main.thread?.unread == false }

      try await RealLumkin.say("What's on today?", in: started)
      try await until("The next reply shows") {
        lumkin.threads.side?.said.last == "Nothing is planned."
      }
    }
  }

  @Test func loadsEarlierMessages() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      for turn in 1...76 {
        try await RealLumkin.say("Turn \(turn)")
        try await until("Turn \(turn) is answered") {
          lumkin.threads.main.said.suffix(2) == ["Turn \(turn)", "Ready when you are."]
        }
      }
      #expect(lumkin.threads.main.said.contains("Turn 1"))

      lumkin.threads.main.letGoOfEarlier()
      #expect(lumkin.threads.main.earlier == .available)
      #expect(lumkin.threads.main.said.first == "Turn 27")
      #expect(lumkin.threads.main.said.last == "Ready when you are.")

      await lumkin.threads.main.loadEarlier()
      lumkin.threads.main.showEarlier()
      #expect(lumkin.threads.main.said.contains("Turn 1"))
      #expect(
        Set(lumkin.threads.main.items.map(\.id)).count == lumkin.threads.main.items.count)
    }
    try await following(on: server) { lumkin in
      let shown = lumkin.threads.main.items.map(\.id)
      #expect(lumkin.threads.main.earlier == .available)

      await lumkin.threads.main.loadEarlier()
      #expect(lumkin.threads.main.earlier == .ready)
      #expect(lumkin.threads.main.items.map(\.id) == shown)

      lumkin.threads.main.showEarlier()
      #expect(lumkin.threads.main.said.contains("Turn 1"))
      #expect(lumkin.threads.main.items.count > shown.count)
      #expect(Set(lumkin.threads.main.items.map(\.id)).count == lumkin.threads.main.items.count)

      lumkin.threads.main.letGoOfEarlier()
      #expect(lumkin.threads.main.earlier == .available)
      #expect(lumkin.threads.main.items.map(\.id) == shown)

      await lumkin.threads.main.loadEarlier()
      lumkin.threads.main.showEarlier()
      #expect(lumkin.threads.main.said.contains("Turn 1"))
    }
  }

  @Test func stopsOnceSignedOut() async throws {
    let server = try await RealLumkin.connected()
    let lumkin = LiveLumkin(server: server, drafts: try .some())
    let following = Task { try await lumkin.follow() }

    try await until("The main thread loads") { lumkin.threads.main.isLoaded }
    try await server.end()
    await #expect {
      try await following.value
    } throws: { error in
      guard case LumkinServer.Failure.signedOut = error else { return false }
      return true
    }
  }

  @Test func saysWhenLumkinCannotBeReached() async throws {
    let lumkin = LiveLumkin(server: .nowhere, drafts: try .some())
    let following = Task { try await lumkin.follow() }
    defer { following.cancel() }

    try await until("It's lost") { lumkin.connection == .lost }
    #expect(!lumkin.threads.main.isLoaded)
  }
}
