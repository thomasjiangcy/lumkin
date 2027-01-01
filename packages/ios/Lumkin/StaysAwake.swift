import UIKit

final class StaysAwake {
  private var task = UIBackgroundTaskIdentifier.invalid

  init() {
    task = UIApplication.shared.beginBackgroundTask { [weak self] in self?.end() }
  }

  static func keepScreenOn(_ isOn: Bool) { UIApplication.shared.isIdleTimerDisabled = isOn }

  func end() {
    guard task != .invalid else { return }

    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
