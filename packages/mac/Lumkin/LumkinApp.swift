import SwiftUI

@main
struct LumkinApp: App {
  @NSApplicationDelegateAdaptor private var delegate: AppDelegate
  @Environment(\.openWindow) private var openWindow

  init() {
    Scrollbars.hideUnlessScrolling()
    loadFonts()
    Aside.empty()
  }

  var body: some Scene {
    Window("Lumkin", id: "main") {
      MainView(
        account: delegate.account, connecting: delegate.connecting, connected: delegate.connected,
        presence: delegate.presence, updates: delegate.updates
      )
      .followsLanguage()
    }
    .windowStyle(.hiddenTitleBar)
    .windowToolbarStyle(.unified)
    .defaultSize(width: 1120, height: 780)
    .defaultLaunchBehavior(delegate.reopening?.hasWindow == false ? .suppressed : .presented)
    .onChange(of: true, initial: true) { delegate.showMain = { openWindow(id: "main") } }
    WindowGroup(id: NookWindow.id, for: String.self) { nook in
      NookWindow(connected: delegate.connected, nook: nook.wrappedValue).followsLanguage()
    }
    .windowToolbarStyle(.unified)
    .defaultSize(width: 480, height: 720)
    .restorationBehavior(.disabled)
    .commandsRemoved()
    .commands {
      Menus(connected: delegate.connected) { nook in
        delegate.connected?.open(nook: nook.id)
        openWindow(id: NookWindow.id, value: nook.id)
      }
    }
    WindowGroup(id: LiveWindow.id, for: URL.self) { address in
      LiveWindow(connected: delegate.connected, address: address.wrappedValue).followsLanguage()
    }
    .windowToolbarStyle(.unified)
    .defaultSize(width: 1120, height: 780)
    .restorationBehavior(.disabled)
    .commandsRemoved()
    Settings {
      SettingsView(connected: delegate.connected, notices: delegate.notices).followsLanguage()
    }
  }
}
