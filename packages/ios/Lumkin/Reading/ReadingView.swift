import SwiftUI

struct ReadingView: View {
  let account: Account
  let session: Session

  @Environment(\.scenePhase) private var scenePhase
  @State private var threads: LiveThreads
  @State private var signingOut = false
  @State private var signOutFailed = false

  init(account: Account, session: Session) {
    self.account = account
    self.session = session
    _threads = State(initialValue: LiveThreads(session: session))
  }

  var body: some View {
    ReadingScreen(
      main: shown(threads.main), side: threads.side.flatMap(shown), opened: threads.side?.id,
      connection: threads.connection, lumkin: session.address.name, signingOut: signingOut,
      signOutFailed: $signOutFailed, actions: actions
    )
    .task(id: scenePhase == .background) {
      if scenePhase != .background { await follow() }
    }
    .onChange(of: threads.connection) { before, now in
      if now == .lost { announce("Can't reach Lumkin") }
      if before == .lost { announce("Connected") }
    }
  }

  private var actions: ReadingScreen.Actions {
    ReadingScreen.Actions(
      open: { id in threads.open(id) }, close: threads.close,
      signOut: signOut, forget: { try? account.forget() })
  }

  private func shown(_ thread: LiveThread) -> Conversation? {
    guard thread.isLoaded else { return nil }

    return Conversation(
      items: thread.items, earlierShown: thread.earlierShown, earlier: thread.earlier,
      loadEarlier: { Task { await thread.loadEarlier() } }, showEarlier: thread.showEarlier)
  }

  private func follow() async {
    do {
      try await threads.follow()
    } catch LumkinServer.Failure.signedOut {
      try? account.forgetEnded()
    } catch {}
  }

  private func signOut() {
    signingOut = true

    Task {
      defer { signingOut = false }

      do {
        try await account.signOut()
      } catch {
        signOutFailed = true
      }
    }
  }
}
