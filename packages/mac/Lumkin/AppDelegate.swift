import AppKit
import Observation
import WebKit

@Observable final class AppDelegate: NSObject, NSApplicationDelegate {
  let account: Account
  let connecting: Connecting
  private(set) var connected: OpenLumkin?
  @ObservationIgnored var showMain = {}

  override init() {
    let account = Account(
      saved: SavedSession(service: Bundle.main.bundleIdentifier ?? "Lumkin"),
      drafts: Drafts(store: .standard), files: .own, pages: .default())

    self.account = account
    connecting = Connecting(account: account) { NSWorkspace.shared.open($0) }
    super.init()
    follow(account.session)
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    Task {
      for await session in Observations({ [account] in account.session }) { follow(session) }
    }
    Task {
      let wakes = NSWorkspace.shared.notificationCenter.notifications(
        named: NSWorkspace.didWakeNotification)
      for await _ in wakes.map({ _ in }) { connected?.follow() }
    }
  }

  func applicationDidBecomeActive(_ notification: Notification) { account.reopen() }

  func applicationShouldTerminateAfterLastWindowClosed(_ application: NSApplication) -> Bool {
    false
  }

  func applicationShouldHandleReopen(
    _ application: NSApplication, hasVisibleWindows: Bool
  ) -> Bool {
    showMain()
    return false
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls { AppLink(url).map(connecting.open) }
    application.activate()
  }

  private func follow(_ session: Session?) {
    guard session != connected?.server.session else { return }

    connected?.leave()
    connected = session.map { OpenLumkin(to: $0, for: account) }
    connected?.follow()
  }
}
