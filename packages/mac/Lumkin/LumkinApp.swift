import SwiftUI

@main
struct LumkinApp: App {
  @NSApplicationDelegateAdaptor private var delegate: AppDelegate
  @Environment(\.openWindow) private var openWindow

  init() {
    loadFonts()
    Aside.empty()
  }

  var body: some Scene {
    Window("Lumkin", id: "main") {
      MainView(
        account: delegate.account, connecting: delegate.connecting, connected: delegate.connected,
        presence: delegate.presence
      )
      .followsLanguage()
      .onAppear { delegate.showMain = { openWindow(id: "main") } }
    }
    .windowStyle(.hiddenTitleBar)
    .windowToolbarStyle(.unified)
    .defaultSize(width: 1120, height: 780)
    .defaultLaunchBehavior(.presented)
    WindowGroup(id: NookWindow.id, for: String.self) { nook in
      NookWindow(connected: delegate.connected, nook: nook.wrappedValue).followsLanguage()
    }
    .windowToolbarStyle(.unified)
    .defaultSize(width: 480, height: 720)
    .restorationBehavior(.disabled)
    .commandsRemoved()
    .commands {
      CommandGroup(after: .appSettings) {
        Button(String(words: .Words.buttonsSignOut)) { delegate.connected?.signOut() }
          .disabled(delegate.connected?.isSigningOut ?? true)
      }
    }
  }
}
