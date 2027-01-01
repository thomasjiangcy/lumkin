import Foundation

nonisolated struct SentMessage: Codable, Equatable {
  let key: String
  let text: String
  var files: [SentFile] = []
  let after: Int
  var at = Date.now
  var queueId: String?
  var isReceived = false
  var isInThread = false

  var content: [ContentPart] { [.text(text)] + files.map(ContentPart.file) }

  func isSame(as content: [ContentPart]) -> Bool {
    content.text == text && content.files.map(\.hash) == files.map(\.hash)
  }
}

nonisolated extension Transcript {
  func arrived(of tried: [SentMessage]) -> Set<String> {
    var transcript = self
    transcript.sent += tried
    transcript.findSent()
    return Set(transcript.sent.filter(\.isInThread).map(\.key))
  }

  mutating func findSent() {
    let inputs = events.compactMap { event in
      if case .input(let input) = event.what {
        (id: input.queueId, content: input.content, seq: event.seq)
      } else {
        nil
      }
    }
    let shown = inputs + waiting.map { (id: $0.id, content: $0.content, seq: Int.max) }

    for index in sent.indices where !sent[index].isInThread {
      let message = sent[index]
      let known = message.queueId
      let found = shown.first { each in
        if let known { return each.id == known }
        return each.seq > message.after && message.isSame(as: each.content)
          && !sent.contains { $0.queueId == each.id }
      }

      if let found {
        sent[index].queueId = found.id
        sent[index].isInThread = true
      }
    }
  }
}
