import SwiftUI

struct ConnectScreen: View {
  enum Problem: CaseIterable {
    case notACode, used, interrupted, noCamera, noScanner, signedOut

    var words: LocalizedStringResource {
      switch self {
      case .notACode: .Words.appConnectNotACode
      case .used: .Words.appConnectUsed
      case .interrupted: .Words.appConnectInterrupted
      case .noCamera: .Words.appConnectNoCamera
      case .noScanner: .Words.appConnectNoScanner
      case .signedOut: .Words.appConnectSignedOut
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
      title: String(localized: .Words.appConnectTitle),
      words: String(
        localized: canScan ? .Words.appConnectThenScan : .Words.appConnectThenPaste),
      problem: problem.map { String(localized: $0.words) }
    ) {
      if canScan {
        Button(connecting ? .Words.buttonsConnecting : .Words.appConnectScan, action: scan)
          .buttonStyle(.lumkin(.primary, busy: connecting))
        Button(.Words.appConnectPaste, action: paste)
          .buttonStyle(.lumkin(.plain))
      } else {
        Button(connecting ? .Words.buttonsConnecting : .Words.appConnectPaste, action: paste)
          .buttonStyle(.lumkin(.primary, busy: connecting))
      }
    }
    .background(.bg)
    .disabled(connecting)
  }
}
