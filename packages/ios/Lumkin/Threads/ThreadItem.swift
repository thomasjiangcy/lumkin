import Foundation

nonisolated struct ThreadItem: Identifiable, Equatable {
  enum Kind: Equatable {
    case day(String)
    case you(Message)
    case lumkin(Message)
    case letter(Letter, since: Letter?)
    case working(ToolWords?)
    case connected(String)
    case failed(FailureWords)
    case stopped
    case new
  }

  let id: String
  var kind: Kind
  var seq: Int?
  var event: String?
  var refused: Asked?
}

nonisolated struct Asked: Equatable {
  let text: String
  let files: [SentFile]
}

nonisolated extension ThreadItem {
  var isWorking: Bool {
    if case .working = kind { true } else { false }
  }

  var message: Message? {
    switch kind {
    case .you(let message), .lumkin(let message): message
    default: nil
    }
  }

  var isLetter: Bool {
    if case .letter = kind { true } else { false }
  }
}

nonisolated struct Message: Equatable {
  var from: String?
  var steps: [Step] = []
  var files: [SentFile] = []
  var text = ""
  var about: String?
  var nook: ThreadEvent.AboutNook?
  var thread: ThreadOn?
  var event: String?
  var at: Date?
}

nonisolated struct Step: Identifiable, Equatable {
  enum Kind: Equatable {
    case tool(ToolWords, State)
    case thought(heading: String?, text: String)
  }

  enum State: Equatable {
    case asked, running, waiting, done, failed, stopped, skipped
  }

  let id: String
  var kind: Kind
  var subject: Subject?
  var pages: [ThreadEvent.Page]?
  var file: TouchedFile?
}

nonisolated extension [Step] {
  var running: ToolWords? {
    let calls = compactMap { step in
      if case .tool(let words, let state) = step.kind { (words: words, state: state) } else { nil }
    }
    return (calls.first { $0.state == .running } ?? calls.first { $0.state == .asked })?.words
  }

  var summary: String {
    typealias Words = LocalizedStringResource.Words

    var kinds: [(words: ToolWords, state: Step.State, count: Int)] = []

    for case .tool(let words, let state) in map(\.kind) {
      let said = words.inSummary(state)

      if let found = kinds.firstIndex(where: { $0.words.inSummary($0.state) == said }) {
        kinds[found].count += 1
      } else {
        kinds.append((words, state, 1))
      }
    }

    let said = kinds.map { $0.words.inSummary($0.state, times: $0.count) }
    guard let first = said.first else {
      return String(words: Words.summaryThoughtItOver).uppercasedFirst
    }
    let listed = said.prefix(3).dropFirst().reduce(first) { steps, step in
      String(words: Words.summaryList(steps: steps, step: step))
    }
    let words =
      said.count > 3
      ? String(words: Words.summaryMore(steps: listed, count: said.count - 3)) : listed
    return words.uppercasedFirst
  }
}
