import UserNotifications

nonisolated final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler show: @escaping (UNNotificationContent) -> Void
  ) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      return show(request.content)
    }

    if let key = try? SealingKey.shared.read() { try? content.open(with: key) }
    show(content)
  }
}
