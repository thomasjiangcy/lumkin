import Foundation

nonisolated struct ThreadItem: Identifiable, Equatable {
  enum Kind: Equatable {
    case day(String)
    case you(Message)
    case lumkin(Message)
    case working(ToolWords?)
    case connected(String)
    case failed(FailureWords)
    case stopped
    case new
  }

  let id: String
  var kind: Kind
  var seq: Int?
}

nonisolated extension ThreadItem {
  var isWorking: Bool {
    if case .working = kind { true } else { false }
  }
}

nonisolated struct Message: Equatable {
  var from: String?
  var steps: [Step] = []
  var files: [SentFile] = []
  var text = ""
  var about: String?
  var thread: ThreadOn?
  var event: String?
}

nonisolated struct Step: Identifiable, Equatable {
  enum Kind: Equatable {
    case tool(ToolWords, State)
    case thought(heading: String?, text: String)
    case said(String)
  }

  enum State: Equatable {
    case asked, running, waiting, done, failed, stopped, skipped
  }

  let id: String
  var kind: Kind
}

nonisolated extension [Step] {
  var running: ToolWords? {
    let calls = compactMap { step in
      if case .tool(let words, let state) = step.kind { (words: words, state: state) } else { nil }
    }
    return (calls.first { $0.state == .running } ?? calls.first { $0.state == .asked })?.words
  }

  var summary: String {
    var tallies: [(tally: ToolWords.Tally, count: Int)] = []

    for case .tool(let words, let state) in map(\.kind) {
      let doing = words.doing.replacing(#/ for$/#, with: "").lowercasedFirst
      let tally =
        switch state {
        case .skipped: ToolWords.Tally("skipped \(doing)")
        case .waiting: ToolWords.Tally("asked about \(doing)")
        default: words.tally
        }

      if let found = tallies.firstIndex(where: { $0.tally.one == tally.one }) {
        tallies[found].count += 1
      } else {
        tallies.append((tally, 1))
      }
    }

    let parts = tallies.map { $0.tally.words(for: $0.count) }
    let words =
      parts.count > 3
      ? "\(parts.prefix(3).joined(separator: ", ")) and \(parts.count - 3) more"
      : parts.joined(separator: ", ")
    return words.isEmpty ? "Thought it over" : words.uppercasedFirst
  }
}
