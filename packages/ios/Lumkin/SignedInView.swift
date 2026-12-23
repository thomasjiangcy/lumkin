import SwiftUI

struct SignedInView: View {
  let account: Account
  let session: Session

  @Environment(\.scenePhase) private var scenePhase
  @State private var status = SignedInScreen.Status.checking
  @State private var signingOut = false
  @State private var signOutFailed = false

  var body: some View {
    SignedInScreen(
      lumkin: session.address.name, status: status, signingOut: signingOut,
      signOutFailed: signOutFailed, signOut: signOut, forget: { try? account.forget() }
    )
    .task(id: scenePhase) {
      if scenePhase == .active { await check() }
    }
  }

  private func check() async {
    let before = status

    do {
      try await LumkinServer(address: session.address).check(session)
      status = .connected
    } catch LumkinServer.Failure.signedOut {
      do {
        try account.forgetEnded()
        return
      } catch {
        status = .unreachable
      }
    } catch is CancellationError {
      return
    } catch let error as URLError where error.code == .cancelled {
      return
    } catch {
      status = .unreachable
    }

    if status != before { announce(status == .connected ? "Connected" : "Can't reach Lumkin") }
  }

  private func signOut() {
    signingOut = true
    signOutFailed = false

    Task {
      defer { signingOut = false }

      do {
        try await account.signOut()
      } catch {
        signOutFailed = true
        announce("Couldn't sign out.")
      }
    }
  }
}
