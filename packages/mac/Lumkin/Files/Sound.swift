import AVFoundation
import AppKit

actor Sound {
  private struct NoMicrophone: Error {}

  static let shared = Sound()
  static let notAllowed = LocalizedStringResource.Words.accountAllowMicrophoneOnMac

  func take(toRecord: Bool) throws {
    if toRecord, AVCaptureDevice.default(for: .audio) == nil { throw NoMicrophone() }
  }

  func letGo() {}

  nonisolated static func beReadyToPlay() {}

  @MainActor static func whenInterrupted(
    _ stop: @escaping @MainActor () -> Void
  ) -> [Task<Void, Never>] {
    let sleeps = NSWorkspace.shared.notificationCenter.notifications(
      named: NSWorkspace.willSleepNotification
    ).map { _ in }

    return [Task { for await _ in sleeps { stop() } }]
  }
}
