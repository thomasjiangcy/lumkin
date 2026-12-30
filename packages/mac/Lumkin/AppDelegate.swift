import AppKit
import Observation
import UserNotifications
import WebKit

@Observable final class AppDelegate: NSObject, NSApplicationDelegate {
  let account: Account
  let connecting: Connecting
  let notices = Notices()
  let presence = Presence()
  private(set) var connected: OpenLumkin?
  @ObservationIgnored var showMain = {}
  @ObservationIgnored private var arrived: [Arrived] = []

  override init() {
    let account = Account(
      saved: SavedSession(service: Bundle.main.bundleIdentifier ?? "Lumkin"),
      drafts: Drafts(store: .standard), files: .own, pages: .default())

    self.account = account
    connecting = Connecting(account: account) { NSWorkspace.shared.open($0) }
    super.init()
    follow(account.session)
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    UNUserNotificationCenter.current().delegate = self
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    presence.follow()
    Task {
      for await session in Observations({ [account] in account.session }) { follow(session) }
    }
    Task {
      let wakes = NSWorkspace.shared.notificationCenter.notifications(
        named: NSWorkspace.didWakeNotification)
      for await _ in wakes.map({ _ in }) { connected?.follow() }
    }
  }

  func applicationDidBecomeActive(_ notification: Notification) {
    account.reopen()
    Task { await notices.check() }
  }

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
    let files = urls.filter(\.isFileURL).map(PickedFile.init(file:))
    if !files.isEmpty { take(Arrived(files: files)) }

    for link in urls.compactMap(AppLink.init) {
      if case .shared(let id) = link {
        if let folder = HandoverFolder.own, let shared = try? HandoverFolder.take(id, from: folder)
        {
          take(shared)
        }
      } else {
        connecting.open(link)
      }
    }
    showMain()
    application.activate()
  }

  private func take(_ new: Arrived) {
    arrived.append(new)
    handOverArrived()
  }

  private func handOverArrived() {
    guard let composer = connected?.lumkin.threads.main.composer else { return }

    for each in arrived { each.add(to: composer) }
    arrived = []
  }

  private func follow(_ session: Session?) {
    guard session != connected?.server.session else { return }

    connected?.leave()
    if session == nil { notices.startOver() }
    connected = session.map { OpenLumkin(to: $0, for: account, telling: notices) }
    connected?.follow()
    handOverArrived()
  }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler show: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    show([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    guard let place = Notice.Place(response.notification.request.content) else { return done() }

    if let reply = response as? UNTextInputNotificationResponse, let connected {
      Task {
        await connected.reply(reply.userText, to: place)
        done()
      }
    } else {
      notices.tapped = place
      showMain()
      NSApp.activate()
      done()
    }
  }
}
