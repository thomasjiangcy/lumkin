import Foundation
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct LettingGoTests {
  @Test func ofANookClosedBeforeItOpens() async throws {
    try await letsGo {
      let nook = NookPage("n", at: ServerAddress("http://localhost:9")!.url)
      let opening = Task { await nook.open() }
      try await Task.sleep(for: .milliseconds(300))
      opening.cancel()
      return nook
    }
  }

  @Test func ofANookOnceClosed() async throws {
    let server = try await RealLumkin.connected()
    let listed = try #require(try await server.nooks().first)

    try await letsGo {
      let nook = NookPage(listed.id, at: server.page(of: listed.id, inside: ""), on: server)
      let opening = Task { await nook.open() }
      try await until("It opens") { nook.isReady }
      opening.cancel()
      return nook
    }
  }

  @Test func ofAThreadThatCannotBeReached() async throws {
    let parent = try JSONDecoder().decode(
      ThreadEvent.self,
      from: Data(#"{"id":"e","seq":1,"createdAt":1,"threadId":"main","type":"nothing"}"#.utf8))

    try await letsGo {
      let threads = LiveThreads(server: .nowhere, drafts: try .some())
      threads.open(on: parent, id: "side")
      return threads
    }
  }
}
