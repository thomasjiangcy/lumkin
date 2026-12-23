import SwiftUI

@main
struct LumkinApp: App {
  @Environment(\.scenePhase) private var scenePhase
  @State private var account = Account(saved: SavedSession(service: "session"))

  init() {
    loadFonts()
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if let session = account.session {
          SignedInView(account: account, session: session)
        } else {
          ConnectView(account: account)
        }
      }
      .onChange(of: scenePhase) {
        if scenePhase == .active { account.reopen() }
      }
    }
  }
}
