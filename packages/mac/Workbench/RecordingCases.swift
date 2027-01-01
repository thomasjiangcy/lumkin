import SwiftUI

private func spoken(_ recorder: Recorder?, problem: String? = nil) -> Writing {
  Writing(draft: .constant(""), problem: problem, recorder: recorder)
}

let recording = [
  Case("Recording/started", Reading(main: trip, writing: spoken(recorded(.recording, 0)))),
  Case("Recording/recording", Reading(main: trip, writing: spoken(recorded(.recording, 7)))),
  Case("Recording/transcribing", Reading(main: trip, writing: spoken(recorded(.transcribing, 7)))),
  Case(
    "Recording/checking",
    Reading(main: trip, writing: Writing(draft: .constant(said), isChecking: true))),
  Case(
    "Recording/not-transcribed",
    Reading(
      main: trip,
      writing: spoken(recorded(.held, 7), problem: String(words: .Words.filesNotTranscribed)))),
  Case(
    "Recording/thread",
    Reading(main: trip, opened: "3", sideWriting: spoken(recorded(.recording, 7)))),
]
