import SwiftUI

struct MainView: View {
  let account: Account
  let connecting: Connecting

  @State private var signOutFailed = false

  var body: some View {
    if account.session == nil {
      ConnectView(account: account, connecting: connecting)
    } else {
      SetupPage(
        title: String(words: .Words.buttonsConnected), words: account.session?.address.name,
        problem: signOutFailed ? String(words: .Words.accountNotSignedOut) : nil
      ) {
        Button(.Words.buttonsSignOut, action: signOut).buttonStyle(.lumkin(.plain))
      }
    }
  }

  private func signOut() {
    Task {
      do {
        try await account.signOut()
        signOutFailed = false
      } catch { signOutFailed = true }
    }
  }
}
