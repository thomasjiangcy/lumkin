import SwiftUI

struct ConnectScreen: View {
  enum Problem: CaseIterable {
    case notACode, used, interrupted, noCamera, noScanner, signedOut

    var words: String {
      switch self {
      case .notACode: "That isn't a code from Lumkin."
      case .used: "That code has run out or been used. Ask Lumkin for a new one."
      case .interrupted: "Couldn't connect. Try again, or ask Lumkin for a new code."
      case .noCamera: "Allow the camera in Settings, or paste the code."
      case .noScanner: "The camera didn't start. Try again, or paste the code."
      case .signedOut: "You were signed out. Ask Lumkin for a new code."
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
      words: "Ask Lumkin to connect the app, then \(canScan ? "scan" : "paste") the code.",
      problem: problem?.words
    ) {
      if canScan {
        Button(connecting ? "Connecting…" : "Scan code", action: scan)
          .buttonStyle(.lumkin(.primary, busy: connecting))
        Button("Paste code", action: paste)
          .buttonStyle(.lumkin(.plain))
      } else {
        Button(connecting ? "Connecting…" : "Paste code", action: paste)
          .buttonStyle(.lumkin(.primary, busy: connecting))
      }
    }
    .background(.bg)
    .disabled(connecting)
  }
}
