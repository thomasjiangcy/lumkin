import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting
  let connected: OpenLumkin?

  var body: some View {
    if let connected {
      ReadingView(connected: connected).id(ObjectIdentifier(connected))
    } else {
      ConnectView(account: account, connecting: connecting)
    }
  }
}
