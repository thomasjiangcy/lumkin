import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting

  var body: some View {
    if account.session == nil {
      ConnectView(account: account, connecting: connecting)
    } else {
      SetupPage(title: String(words: .Words.buttonsConnected), words: account.session?.address.name)
      {
        Button(.Words.buttonsSignOut) { Task { try? await account.signOut() } }
          .buttonStyle(.lumkin(.plain))
      }
    }
  }
}
