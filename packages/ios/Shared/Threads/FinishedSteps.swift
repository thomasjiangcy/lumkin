nonisolated extension ThreadEvent {
  var endsTurn: Bool {
    if case .turnFinished = what { true } else { false }
  }
}

nonisolated extension [ThreadEvent] {
  var withoutFinishedSteps: [ThreadEvent] {
    let end = (lastIndex(where: \.endsTurn) ?? -1) + 1
    var kept: [ThreadEvent] = []
    var endsTurn = false

    for event in self[..<end].reversed() {
      switch event.what {
      case .answered(let answered):
        if answered.connected != nil { kept.append(event) }
      case .toolFinished(let finished):
        if finished.sent != nil || finished.held != nil { kept.append(event) }
      case .input, .sent, .runFailed:
        kept.append(event)
      case .turnFinished:
        endsTurn = true
        kept.append(event)
      case .responded(var responded):
        let said = responded.stopReason == "error" ? [] : responded.content
        let words = said.filter(\.isWords)

        if endsTurn || !words.isEmpty {
          var event = event
          responded.content = words
          event.what = .responded(responded)
          kept.append(event)
        }
        endsTurn = false
      case .toolStarted, .other:
        break
      }
    }
    return kept.reversed() + self[end...]
  }
}
