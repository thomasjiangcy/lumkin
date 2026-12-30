import Foundation

final class StaysAwake {
  private static var screen: (any NSObjectProtocol)?
  private var activity: (any NSObjectProtocol)?

  init(
    options: ProcessInfo.ActivityOptions = .userInitiated, reason: String = "Sending to Lumkin"
  ) {
    activity = ProcessInfo.processInfo.beginActivity(options: options, reason: reason)
  }

  static func keepScreenOn(_ isOn: Bool) {
    if !isOn {
      screen.map(ProcessInfo.processInfo.endActivity)
      screen = nil
    } else if screen == nil {
      screen = ProcessInfo.processInfo.beginActivity(
        options: [.userInitiated, .idleDisplaySleepDisabled], reason: "Recording for Lumkin")
    }
  }

  func end() {
    activity.map(ProcessInfo.processInfo.endActivity)
    activity = nil
  }
}
