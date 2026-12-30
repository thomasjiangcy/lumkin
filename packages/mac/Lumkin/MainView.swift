import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting
  let connected: OpenLumkin?
  let presence: Presence
  let updates: Updates

  var body: some View {
    shown.background { GrowsWithEquals() }
  }

  @ViewBuilder private var shown: some View {
    if let connected, let problem = connected.fit.problem {
      UpdatePage(
        problem: problem, updates: updates, hasUnsent: connected.lumkin.threads.isBusy
      ) {
        try await connected.update(to: $0)
      }
    } else if let connected {
      ReadingView(connected: connected, presence: presence, updates: updates).id(
        ObjectIdentifier(connected))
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
