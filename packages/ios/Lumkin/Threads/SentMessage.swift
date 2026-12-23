import Foundation

nonisolated struct SentMessage: Codable, Equatable {
  let key: String
  let text: String
  let after: Int
  var at = Date.now
  var queueId: String?
  var isReceived = false
  var isInThread = false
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
        (id: input.queueId, text: input.content.text, seq: event.seq)
      } else {
        nil
      }
    }
    let shown = inputs + waiting.map { (id: $0.id, text: $0.content.text, seq: Int.max) }

    for index in sent.indices where !sent[index].isInThread {
      let message = sent[index]
      let known = message.queueId
      let found = shown.first { each in
        if let known { return each.id == known }
        return each.seq > message.after && each.text == message.text
          && !sent.contains { $0.queueId == each.id }
      }

      if let found {
        sent[index].queueId = found.id
        sent[index].isInThread = true
      }
    }
  }
}
