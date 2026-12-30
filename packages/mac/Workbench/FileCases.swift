import SwiftUI

private func written(
  _ draft: String = "", problem: String? = nil, _ attached: Attached...
) -> Writing {
  Writing(draft: .constant(draft), problem: problem, attached: attached)
}

private struct Dropping: View {
  var body: some View { Reading(main: trip).overlay { DropVeil(isShown: true) } }
}

let files = [
  Case(
    "Files/attached",
    Reading(
      main: trip,
      writing: written(
        "Which one is by the lake?", attached("dusk"), attached("larches", .uploading(0.4)),
        attached("steps"), attached("quote")))),
  Case(
    "Files/did-not-upload",
    Reading(
      main: trip,
      writing: written(
        "", attached("dusk"),
        attached("quote", .failed("Didn't upload. Try again", canRetry: true))))),
  Case(
    "Files/in-a-thread",
    Reading(main: trip, opened: "3", sideWriting: written("", attached("larches")))),
  Case("Files/dropping", Dropping()),
]
