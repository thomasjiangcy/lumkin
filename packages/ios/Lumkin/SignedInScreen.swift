import SwiftUI

struct SignedInScreen: View {
  enum Status {
    case checking, connected, unreachable
  }

  let lumkin: String
  let status: Status
  let signingOut: Bool
  let signOutFailed: Bool
  let signOut: () -> Void
  let forget: () -> Void

  var body: some View {
    TitledPage(title: title, words: lumkin, problem: signOutFailed ? "Couldn't sign out." : nil) {
      Button(signingOut ? "Signing out…" : "Sign out", action: signOut)
        .buttonStyle(.lumkin(.plain, busy: signingOut))
        .disabled(signingOut)
      if signOutFailed {
        Button("Sign out on this device only", action: forget)
          .buttonStyle(.lumkin(.quiet))
      }
    }
  }

  private var title: String {
    switch status {
    case .checking: "Connecting…"
    case .connected: "Connected"
    case .unreachable: "Can't reach Lumkin"
    }
  }
}
