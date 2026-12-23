import Foundation
import Testing

@testable import Lumkin

private final class Tests {}

private struct Page: Decodable {
  struct Tool: Decodable {
    let tool: String
    let arguments: Arguments
    let doing: String
    let did: String
    var code: String?
    let done: [String]
    let waiting: String
    let skipped: String
  }

  struct Connection: Decodable {
    let connected: Lumkin.Connected
    let words: String
  }

  struct Failed: Decodable {
    let why: ModelFailure
    let said: String
    let wait: String?
    let next: String?
    let detail: String?
    let reconnect: String?
  }

  let tools: [Tool]
  let connected: [Connection]
  let failures: [Failed]

  static func saved() throws -> Page {
    let file = try #require(Bundle(for: Tests.self).url(forResource: "page", withExtension: "json"))
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    return try decoder.decode(Page.self, from: Data(contentsOf: file))
  }
}

struct PageWordsTests {
  @Test func saysWhatEachToolDoesAsThePageDoes() throws {
    for tool in try Page.saved().tools {
      let words = ToolWords(for: tool.tool, tool.arguments)
      func summary(_ count: Int, _ state: Step.State) -> String {
        (0..<count).map { Step(id: String($0), kind: .tool(words, state)) }.summary
      }

      #expect([words.doing, words.did, words.code] == [tool.doing, tool.did, tool.code])
      #expect((1...3).map { summary($0, .done) } == tool.done)
      #expect(summary(1, .waiting) == tool.waiting)
      #expect(summary(1, .skipped) == tool.skipped)
    }
  }

  @Test func saysWhatWasConnectedAsThePageDoes() throws {
    for connection in try Page.saved().connected {
      #expect(connection.connected.words == connection.words)
    }
  }

  @Test func saysWhyLumkinCouldNotAnswerAsThePageDoes() throws {
    let clock = Clock()

    for failure in try Page.saved().failures {
      let words = FailureWords(failure.why, clock)
      let wait = failure.why.resetAt.map { reset in
        failure.wait?
          .replacing("RESETS", with: clock.resets(at: reset))
          .replacing("UNTIL", with: clock.time(reset))
      }

      #expect(words.said == failure.said)
      #expect(words.wait == wait ?? failure.wait)
      #expect(words.detail == failure.detail)
      if failure.reconnect == nil {
        #expect(words.next == failure.next)
      } else {
        #expect(words.next == "Reconnect it in your browser, then send a message to carry on.")
      }
    }
  }
}
