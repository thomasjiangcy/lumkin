import AppKit
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
  let account: Account
  let connecting: Connecting

  override init() {
    let account = Account(
      saved: SavedSession(service: Bundle.main.bundleIdentifier ?? "Lumkin"),
      drafts: Drafts(store: .standard), files: .own, pages: .default())

    self.account = account
    connecting = Connecting(account: account) { NSWorkspace.shared.open($0) }
    super.init()
  }

  func applicationDidBecomeActive(_ notification: Notification) { account.reopen() }

  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls { AppLink(url).map(connecting.open) }
    application.activate()
  }
}
