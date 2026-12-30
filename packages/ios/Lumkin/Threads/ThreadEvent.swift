import Foundation

nonisolated struct ThreadEvent: Decodable, Equatable {
  enum What: Equatable {
    case input(Input)
    case responded(Responded)
    case toolStarted(ToolStarted)
    case toolFinished(ToolFinished)
    case answered(Answered)
    case sent(Sent)
    case runFailed(RunFailed)
    case turnFinished(TurnFinished)
    case other
  }

  struct Input: Decodable, Equatable {
    let queueId: String
    let receivedAt: Date
    let content: [ContentPart]
    var authorName: String?
    var automationId: String?
  }

  struct Responded: Decodable, Equatable {
    var content: [ModelPart]
    let stopReason: String
    var error: ModelFailure?

    var isReply: Bool { ["stop", "length"].contains(stopReason) }
  }

  struct ToolStarted: Decodable, Equatable {
    let toolCallId: String
  }

  struct ToolFinished: Decodable, Equatable {
    let toolCallId: String
    let isError: Bool
    var asked: Bool?
    var stopped: Bool?
    var sent: [SentFile]?
    var held: String?
    var pages: [Page]?
    var file: Touched?

    struct Touched: Decodable, Equatable {
      let path: String
      var added: Int?
      var removed: Int?
    }
  }

  struct Page: Decodable, Equatable {
    let url: String
    var title: String?
  }

  struct Answered: Decodable, Equatable {
    let toolCallId: String
    let answer: String
    var connected: Connected?
  }

  struct Sent: Decodable, Equatable {
    var automationId: String?
    var name: String?
    var event: UpcomingEvent?
    var nook: AboutNook?
    var card: Card?
    let content: [ContentPart]
  }

  struct Card: Decodable, Equatable { let id: String }

  struct AboutNook: Decodable, Equatable {
    let id: String
    let name: String
    let state: String
    var error: ModelFailure?
  }

  struct RunFailed: Decodable, Equatable {
    let name: String
    var error: ModelFailure?
  }

  struct TurnFinished: Decodable, Equatable {
    let reason: String
  }

  let id: String
  let threadId: String
  let seq: Int
  let createdAt: Date
  var what: What

  private enum Key: CodingKey {
    case id, threadId, seq, createdAt, type, data
  }

  init(from decoder: any Decoder) throws {
    let event = try decoder.container(keyedBy: Key.self)
    id = try event.decode(String.self, forKey: .id)
    threadId = try event.decode(String.self, forKey: .threadId)
    seq = try event.decode(Int.self, forKey: .seq)
    createdAt = try event.decode(Date.self, forKey: .createdAt)
    what =
      switch try event.decode(String.self, forKey: .type) {
      case "input": .input(try event.decode(Input.self, forKey: .data))
      case "model-responded": .responded(try event.decode(Responded.self, forKey: .data))
      case "tool-started": .toolStarted(try event.decode(ToolStarted.self, forKey: .data))
      case "tool-finished": .toolFinished(try event.decode(ToolFinished.self, forKey: .data))
      case "answered": .answered(try event.decode(Answered.self, forKey: .data))
      case "sent": .sent(try event.decode(Sent.self, forKey: .data))
      case "run-failed": .runFailed(try event.decode(RunFailed.self, forKey: .data))
      case "turn-finished": .turnFinished(try event.decode(TurnFinished.self, forKey: .data))
      default: .other
      }
  }
}

nonisolated enum ModelPart: Decodable, Equatable {
  case text(String)
  case thinking(String)
  case toolCall(id: String, name: String, arguments: Arguments)
  case other

  private enum Key: CodingKey {
    case type, text, thinking, id, name, arguments
  }

  init(from decoder: any Decoder) throws {
    let part = try decoder.container(keyedBy: Key.self)

    self =
      switch try part.decode(String.self, forKey: .type) {
      case "text": .text(try part.decode(String.self, forKey: .text))
      case "thinking": .thinking(try part.decode(String.self, forKey: .thinking))
      case "toolCall": try Self.toolCall(in: part)
      default: .other
      }
  }

  private static func toolCall(in part: KeyedDecodingContainer<Key>) throws -> Self {
    let name = try part.decode(String.self, forKey: .name)
    let arguments = (try? part.decode(Arguments.self, forKey: .arguments)) ?? Arguments()

    return .toolCall(
      id: try part.decode(String.self, forKey: .id), name: name,
      arguments: arguments)
  }

  var isStep: Bool {
    switch self {
    case .toolCall(_, let name, _): name != "thread__reply"
    case .thinking(let words): !words.isBlank
    case .text, .other: false
    }
  }

  var isWords: Bool {
    if case .text(let words) = self { !words.isBlank } else { false }
  }
}

nonisolated struct Arguments: Decodable, Equatable {
  private struct Key: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }

    init(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
  }

  private var words: [String: String] = [:]

  init() {}

  init(from decoder: any Decoder) throws {
    let arguments = try decoder.container(keyedBy: Key.self)

    for key in arguments.allKeys {
      words[key.stringValue] =
        (try? arguments.decode(String.self, forKey: key))
        ?? (try? arguments.decode(Int.self, forKey: key)).map { String($0) }
    }
  }

  subscript(name: String) -> String { words[name] ?? "" }
}

nonisolated struct ModelFailure: Decodable, Equatable {
  let message: String
  var reason: String?
  var resetAt: Date?
  var provider: String?
}

nonisolated struct Connected: Decodable, Equatable {
  let kind: String
  var provider: String?
  var account: String?
  var name: String?
  var did: String?
  var without: [String]?
  var permission: String?
}

nonisolated enum ContentPart: Decodable, Equatable {
  case text(String)
  case file(SentFile)
  case other

  private enum Key: CodingKey {
    case type, text
  }

  init(from decoder: any Decoder) throws {
    let part = try decoder.container(keyedBy: Key.self)

    self =
      switch try part.decode(String.self, forKey: .type) {
      case "text": .text(try part.decode(String.self, forKey: .text))
      case "file": .file(try SentFile(from: decoder))
      default: .other
      }
  }
}

nonisolated struct SentFile: Codable, Equatable {
  struct Transcript: Codable, Equatable {
    var text: String?
    var missing: String?
    var until: Date?
  }

  struct Dimensions: Codable, Equatable {
    let width: Int
    let height: Int
  }

  var hash: String?
  var mediaType: String
  var size: Int?
  var name: String?
  var seconds: Int?
  var dimensions: Dimensions?
  var recorded: Bool?
  var transcript: Transcript?
}

nonisolated struct ThreadOn: Decodable, Equatable {
  let id: String
  let parentEventId: String
  let replies: Int
  let latest: String?
  let working: Bool
  let unread: Bool
  let asking: Bool
}

nonisolated struct ThreadRead: Decodable {
  struct Waiting: Decodable {
    let id: String
    let content: [ContentPart]
    let createdAt: Date
  }

  let parent: ThreadEvent?
  let showSteps: Bool
  let language: String?
  let earlier: Int?
  let readUpTo: Int?
  let events: [ThreadEvent]
  let waiting: [Waiting]
  let asks: [Known<Ask>]
  let held: [Known<Letter>]?
  let threads: [ThreadOn]
}

nonisolated struct Known<Value: Decodable>: Decodable {
  let value: Value?

  init(from decoder: any Decoder) { value = try? Value(from: decoder) }
}

nonisolated struct EarlierEvents: Decodable {
  let events: [ThreadEvent]
  let held: [Known<Letter>]?
  let earlier: Int?
}

nonisolated extension [ContentPart] {
  var text: String {
    compactMap { if case .text(let text) = $0 { text } else { nil } }.joined(separator: "\n")
  }

  var files: [SentFile] {
    compactMap { if case .file(let file) = $0 { file } else { nil } }
  }
}

nonisolated extension String {
  var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

  var isBlank: Bool { trimmed.isEmpty }

  var uppercasedFirst: String { prefix(1).uppercased() + dropFirst() }
}
