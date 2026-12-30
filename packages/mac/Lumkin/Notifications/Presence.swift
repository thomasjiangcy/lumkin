import AppKit
import Observation

@Observable final class Presence {
  private(set) var isAway = false

  @ObservationIgnored private var reasons: Set<String> = []

  func follow() {
    let screen = NSWorkspace.shared.notificationCenter

    for (reason, left, back) in [
      ("asleep", NSWorkspace.screensDidSleepNotification, NSWorkspace.screensDidWakeNotification),
      (
        "switched", NSWorkspace.sessionDidResignActiveNotification,
        NSWorkspace.sessionDidBecomeActiveNotification
      ),
    ] {
      watch(screen, left, back, for: reason)
    }
    watch(
      DistributedNotificationCenter.default(), Notification.Name("com.apple.screenIsLocked"),
      Notification.Name("com.apple.screenIsUnlocked"), for: "locked")
  }

  func leave(for reason: String) {
    reasons.insert(reason)
    isAway = true
  }

  func comeBack(from reason: String) {
    reasons.remove(reason)
    isAway = !reasons.isEmpty
  }

  private func watch(
    _ center: NotificationCenter, _ left: Notification.Name, _ back: Notification.Name,
    for reason: String
  ) {
    Task { for await _ in center.notifications(named: left).map({ _ in }) { leave(for: reason) } }
    Task {
      for await _ in center.notifications(named: back).map({ _ in }) { comeBack(from: reason) }
    }
  }
}
