import UIKit
import UserNotifications

struct Phone {
  nonisolated enum Permission {
    case notAsked, allowed, refused
  }

  var permission: () async -> Permission
  var ask: () async -> Void
  var register: () -> Void
  var unregister: () -> Void
  var openSettings: () -> Void
  var remove: (_ isOver: (Notice.Place) -> Bool) async -> Void
  var removeAll: () -> Void

  static let this = Phone(
    permission: {
      switch await center.notificationSettings().authorizationStatus {
      case .notDetermined: .notAsked
      case .denied: .refused
      default: .allowed
      }
    },
    ask: { _ = try? await center.requestAuthorization(options: [.alert, .sound]) },
    register: { UIApplication.shared.registerForRemoteNotifications() },
    unregister: { UIApplication.shared.unregisterForRemoteNotifications() },
    openSettings: {
      if let settings = URL(string: UIApplication.openNotificationSettingsURLString) {
        UIApplication.shared.open(settings)
      }
    },
    remove: { isOver in
      let key = try? SealingKey.shared.read()
      let over = await center.deliveredNotifications().filter {
        Notice.Place($0.request.content, key: key).map(isOver) ?? false
      }
      center.removeDeliveredNotifications(withIdentifiers: over.map(\.request.identifier))
    },
    removeAll: { center.removeAllDeliveredNotifications() })

  nonisolated private static var center: UNUserNotificationCenter { .current() }
}
