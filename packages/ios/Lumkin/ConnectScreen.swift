import SwiftUI

struct ConnectScreen: View {
  enum Problem: CaseIterable {
    case notACode, used, interrupted, noCamera

    var words: String {
      switch self {
      case .notACode: "That isn't a code from Lumkin."
      case .used: "That code has run out or been used. Ask Lumkin for a new one."
      case .interrupted: "Couldn't connect. Try again, or ask Lumkin for a new code."
      case .noCamera: "Allow the camera in Settings, or paste the code."
      }
    }
  }

  let canScan: Bool
  let connecting: Bool
  let problem: Problem?
  let scan: () -> Void
  let paste: () -> Void

  var body: some View {
    TitledPage(
      title: "Connect to Lumkin",
      words: "Ask Lumkin to connect your iPhone, then \(canScan ? "scan" : "paste") the code.",
      problem: problem?.words
    ) {
      if canScan {
        Button(connecting ? "Connecting…" : "Scan code", action: scan)
          .buttonStyle(.lumkin(.primary))
        Button("Paste code", action: paste)
          .buttonStyle(.lumkin(.plain))
      } else {
        Button(connecting ? "Connecting…" : "Paste code", action: paste)
          .buttonStyle(.lumkin(.primary))
      }
    }
    .disabled(connecting)
  }
}
