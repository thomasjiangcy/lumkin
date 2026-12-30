import SwiftUI
import WebKit

@main
struct LumkinApp: App {
  @UIApplicationDelegateAdaptor private var delegate: AppDelegate
  @Environment(\.scenePhase) private var scenePhase
  @State private var account = Account(
    saved: SavedSession(service: "session"), drafts: Drafts(store: .standard),
    files: .own, pages: .default())

  init() {
    loadFonts()
    Aside.empty()
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if let session = account.session {
          ReadingView(
            account: account, server: LumkinServer(session), notifications: delegate.notifications
          )
          .id(session.token)
        } else {
          ConnectView(account: account)
        }
      }
      .followsLanguage()
      .onChange(of: scenePhase) {
        if scenePhase == .active { account.reopen() }
      }
      .onChange(of: account.session?.token) { before, _ in
        if before != nil { delegate.notifications.startOver() }
      }
    }
  }
}
