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
      MainView(account: delegate.account, connecting: delegate.connecting)
        .followsLanguage()
    }
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 1120, height: 780)
  }
}
