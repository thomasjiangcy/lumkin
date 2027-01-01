import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting
  let connected: OpenLumkin?
  let presence: Presence

  var body: some View {
    if let connected {
      ReadingView(connected: connected, presence: presence).id(ObjectIdentifier(connected))
    } else {
      ConnectView(account: account, connecting: connecting)
    }
  }
}
