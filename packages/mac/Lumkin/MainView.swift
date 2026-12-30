import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting
  let connected: OpenLumkin?
  let presence: Presence

  @Environment(\.openURL) private var openURL

  var body: some View {
    shown.background { GrowsWithEquals() }
  }

  @ViewBuilder private var shown: some View {
    if let connected, let problem = connected.fit.problem {
      UpdatePage(problem: problem, updateApp: { AppDownload.address.map { openURL($0) } }) {
        try await connected.update(to: $0)
      }
    } else if let connected {
      ReadingView(connected: connected, presence: presence).id(ObjectIdentifier(connected))
    } else {
      ConnectView(account: account, connecting: connecting)
    }
  }
}

struct GrowsWithEquals: View {
  var body: some View {
    Button(.Words.menusBiggerText, action: TextSize.grow)
      .keyboardShortcut("=")
      .opacity(0)
      .focusable(false)
      .accessibilityHidden(true)
  }
}
