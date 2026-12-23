nonisolated extension [ThreadEvent] {
  var withoutFinishedSteps: [ThreadEvent] {
    let end = (lastIndex { if case .turnFinished = $0.what { true } else { false } } ?? -1) + 1
    var kept: [ThreadEvent] = []
    var stepFollows = false
    var endsTurn = false

    for event in self[..<end].reversed() {
      switch event.what {
      case .input:
        stepFollows = false
        kept.append(event)
      case .answered(let answered):
        if answered.connected != nil { kept.append(event) }
      case .toolFinished(let finished):
        if finished.sent != nil { kept.append(event) }
      case .sent, .runFailed:
        kept.append(event)
      case .turnFinished:
        endsTurn = true
        kept.append(event)
      case .responded(var responded):
        let said = responded.stopReason == "error" ? [] : responded.content
        let lastStep = said.lastIndex(where: \.isStep)
        let answer = stepFollows ? [] : [ModelPart](said[((lastStep ?? -1) + 1)...])

        if endsTurn || !answer.isEmpty {
          var event = event
          responded.content = answer
          event.what = .responded(responded)
          kept.append(event)
        }
        stepFollows = stepFollows || lastStep != nil
        endsTurn = false
      case .toolStarted, .other:
        break
      }
    }
    return kept.reversed() + self[end...]
  }
}
