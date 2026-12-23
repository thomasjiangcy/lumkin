import UIKit

final class StaysAwake {
  private var task = UIBackgroundTaskIdentifier.invalid

  init() {
    task = UIApplication.shared.beginBackgroundTask { [weak self] in self?.end() }
  }

  func end() {
    guard task != .invalid else { return }

    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
