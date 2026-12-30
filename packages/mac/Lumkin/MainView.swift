import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting
  let connected: OpenLumkin?
  let presence: Presence

  var body: some View {
    shown.background { GrowsWithEquals() }
  }

  @ViewBuilder private var shown: some View {
    if let connected {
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
