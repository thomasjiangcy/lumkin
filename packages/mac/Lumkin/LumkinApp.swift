import SwiftUI

@main
struct LumkinApp: App {
  @NSApplicationDelegateAdaptor private var delegate: AppDelegate

  init() {
    loadFonts()
    Aside.empty()
  }

  var body: some Scene {
    Window("Lumkin", id: "main") {
      MainView(
        account: delegate.account, connecting: delegate.connecting, connected: delegate.connected
      )
      .followsLanguage()
    }
    .windowStyle(.hiddenTitleBar)
    .windowToolbarStyle(.unified)
    .defaultSize(width: 1120, height: 780)
    .commands {
      CommandGroup(after: .appSettings) {
        Button(String(words: .Words.buttonsSignOut)) { delegate.connected?.signOut() }
          .disabled(delegate.connected?.isSigningOut ?? true)
      }
    }
  }
}
