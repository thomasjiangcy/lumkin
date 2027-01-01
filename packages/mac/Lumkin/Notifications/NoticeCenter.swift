import AppKit
import UserNotifications

struct NoticeCenter {
  nonisolated enum Permission {
    case notAsked, allowed, refused
  }

  nonisolated struct Shown: Equatable {
    let id: String
    let said: Notice.Said
    let place: Notice.Place
    var canReply = false
  }

  nonisolated static let reply = "reply"

  var permission: () async -> Permission
  var ask: () async -> Void
  var openSettings: () -> Void
  var show: (Shown) async -> Void
  var remove: (_ isOver: (Notice.Place) -> Bool) async -> Void
  var removeAll: () -> Void

  static let this = NoticeCenter(
    permission: {
      switch await center.notificationSettings().authorizationStatus {
      case .notDetermined: .notAsked
      case .denied: .refused
      default: .allowed
      }
    },
    ask: { _ = try? await center.requestAuthorization(options: [.alert, .sound]) },
    openSettings: {
      let pane = "x-apple.systempreferences:com.apple.Notifications-Settings.extension"
      let app = Bundle.main.bundleIdentifier ?? ""
      if let settings = URL(string: "\(pane)?id=\(app)") { NSWorkspace.shared.open(settings) }
    },
    show: { await add($0) },
    remove: { isOver in
      let over = await center.deliveredNotifications().filter {
        Notice.Place($0.request.content).map(isOver) ?? false
      }
      center.removeDeliveredNotifications(withIdentifiers: over.map(\.request.identifier))
    },
    removeAll: { center.removeAllDeliveredNotifications() })

  nonisolated private static var center: UNUserNotificationCenter { .current() }

  nonisolated private static func add(_ notice: Shown) async {
    center.setNotificationCategories([answering])
    try? await center.add(
      UNNotificationRequest(identifier: notice.id, content: content(of: notice), trigger: nil))
  }

  nonisolated private static var answering: UNNotificationCategory {
    UNNotificationCategory(
      identifier: reply,
      actions: [
        UNTextInputNotificationAction(
          identifier: reply, title: String(words: .Words.notificationsReply), options: [],
          textInputButtonTitle: String(words: .Words.buttonsSend),
          textInputPlaceholder: String(words: .Words.threadWrite(name: KeptAppearance.name)))
      ], intentIdentifiers: [])
  }

  nonisolated static func content(of notice: Shown) -> UNNotificationContent {
    let content = UNMutableNotificationContent()

    content.title = notice.said.title
    content.subtitle = notice.said.subtitle
    content.body = notice.said.body
    content.sound = .default
    content.userInfo = notice.place.userInfo
    if notice.canReply { content.categoryIdentifier = reply }
    switch notice.place {
    case .message(let thread, _): content.threadIdentifier = thread
    case .signIn(let id): content.threadIdentifier = id
    }
    return content
  }
}
