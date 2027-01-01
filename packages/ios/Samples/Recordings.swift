import Foundation

private func levels(_ count: Int) -> [Double] {
  (0..<count).map { place in
    let at = Double(place) * 11 * Recorder.beat
    let word = max(0, sin(at / 4.2) * 0.7 + sin(at / 1.7) * 0.35 + 0.25)
    return min(1, word * (0.65 + 0.35 * abs(sin(at * 2.3))))
  }
}

func recorded(_ state: Recorder.State, _ seconds: Int) -> Recorder {
  Recorder(
    state, levels: levels(Int(Double(seconds) / Recorder.beat)), length: TimeInterval(seconds))
}

let said = "Move the dentist to Thursday afternoon, and tell me if it clashes with anything."
