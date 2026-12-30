import Foundation
import Testing

@testable import Lumkin

private final class Tests {}

private struct Page: Decodable {
  struct Tool: Decodable {
    let tool: String
    let arguments: Arguments
    let doing: String
    let done: String
    var code: String?
    let summaries: [String]
    let waiting: String
    let skipped: String
  }

  struct Mixed: Decodable {
    let tools: [String]
    let summary: String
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

  struct Heard: Decodable {
    let file: SentFile
    let waiting: Bool
    let now: Date
    let note: String?
  }

  struct Asked: Decodable {
    let ask: Ask
    let title: String
  }

  struct Arrived: Decodable {
    let device: Device
    let title: String
    let mark: String
  }

  struct Broken: Decodable {
    let service: Service
    let title: String?
    let logo: String?
  }

  struct File: Decodable {
    let file: SentFile
    let about: String
  }

  struct Missing: Decodable {
    let file: SentFile
    let waiting: Bool
    let about: String
  }

  struct Limits: Decodable {
    let filesPerMessage: Int
    let maxUploadBytes: Int
    let tooLarge: String
  }

  let heard: [Heard]
  let files: [File]
  let missing: [Missing]
  let limits: Limits
  let tools: [Tool]
  let mixed: [Mixed]
  let asks: [Asked]
  let services: [Broken]
  let devices: [Arrived]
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

      #expect([words.doing, words.done, words.code] == [tool.doing, tool.done, tool.code])
      #expect((1...3).map { summary($0, .done) } == tool.summaries)
      #expect(summary(1, .waiting) == tool.waiting)
      #expect(summary(1, .skipped) == tool.skipped)
    }
  }

  @Test func sumsUpDifferentStepsAsThePageDoes() throws {
    for mixed in try Page.saved().mixed {
      let steps = mixed.tools.enumerated().map { index, tool in
        Step(id: String(index), kind: .tool(ToolWords(for: tool, Arguments()), .done))
      }

      #expect(steps.summary == mixed.summary)
    }
  }

  @Test func saysWhatWasConnectedAsThePageDoes() throws {
    for connection in try Page.saved().connected {
      #expect(connection.connected.words == connection.words)
    }
  }

  @Test func namesEachNewSignInAsThePageDoes() throws {
    for arrived in try Page.saved().devices {
      let card = NewSignIn(id: "", device: arrived.device, signedInAt: .now).card

      #expect(card.title == arrived.title)
      #expect(String(describing: card.mark) == arrived.mark)
    }
  }

  @Test func titlesEachCardAsThePageDoes() throws {
    for asked in try Page.saved().asks {
      #expect(asked.ask.card.title == asked.title)
    }
  }

  @Test func saysWhatIsDisconnectedAsThePageDoes() throws {
    for broken in try Page.saved().services {
      let card = broken.service.broken

      #expect(card?.title == broken.title)
      if let logo = broken.logo { #expect(card.map { String(describing: $0.mark) } == logo) }
    }
  }

  @Test func saysWhatWasHeardAsThePageDoes() throws {
    for heard in try Page.saved().heard {
      let clock = Clock(now: heard.now)
      let until = heard.file.transcript?.until.map(clock.time) ?? ""

      #expect(
        heard.file.note(isWaiting: heard.waiting, clock: clock)
          == heard.note?.replacing("UNTIL", with: until))
    }
  }

  @Test func describesFilesAsThePageDoes() throws {
    for described in try Page.saved().files {
      #expect(described.file.about(isWaiting: false) == described.about)
    }
    for missing in try Page.saved().missing {
      #expect(missing.file.about(isWaiting: missing.waiting) == missing.about)
    }
  }

  @Test func hasTheServersLimits() throws {
    let limits = try Page.saved().limits

    #expect(Attachments.most == limits.filesPerMessage)
    #expect(Attachments.largest == limits.maxUploadBytes)
    #expect(Attachments.tooLarge == limits.tooLarge)
    #expect(Attachments.tooMany.contains(" \(limits.filesPerMessage) "))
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
        #expect(words.next == String(localized: .Words.failuresReconnectIt))
      }
    }
  }
}
