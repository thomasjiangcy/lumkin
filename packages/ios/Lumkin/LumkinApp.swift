import SwiftUI

@main
struct LumkinApp: App {
  @Environment(\.scenePhase) private var scenePhase
  @State private var account = Account(
    saved: SavedSession(service: "session"), drafts: Drafts(store: .standard),
    files: .own)

  init() {
    loadFonts()
    Aside.empty()
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if let session = account.session {
          ReadingView(account: account, session: session)
            .id(session.token)
        } else {
          ConnectView(account: account)
        }
      }
      .followsLanguage()
      .onChange(of: scenePhase) {
        if scenePhase == .active { account.reopen() }
      }
    }
  }
}
