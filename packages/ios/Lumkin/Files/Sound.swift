import AVFoundation
import UIKit

actor Sound {
  static let shared = Sound()
  static let notAllowed = LocalizedStringResource.Words.accountAllowMicrophone

  func take(toRecord: Bool) throws {
    let session = AVAudioSession.sharedInstance()

    try session.setCategory(
      toRecord ? .record : .playback, options: toRecord ? .allowBluetoothHFP : [])
    if toRecord { try? session.setAllowHapticsAndSystemSoundsDuringRecording(true) }
    try session.setActive(true)
  }

  func letGo() {
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  nonisolated static func beReadyToPlay() {
    try? AVAudioSession.sharedInstance().setCategory(.playback)
  }

  @MainActor static func whenInterrupted(
    _ stop: @escaping @MainActor () -> Void
  ) -> [Task<Void, Never>] {
    let interruptions = NotificationCenter.default.notifications(
      named: AVAudioSession.interruptionNotification
    ).map { $0.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt }
    let departures = NotificationCenter.default.notifications(
      named: UIApplication.didEnterBackgroundNotification
    ).map { _ in }

    return [
      Task {
        for await kind in interruptions
        where kind == AVAudioSession.InterruptionType.began.rawValue { stop() }
      },
      Task { for await _ in departures { stop() } },
    ]
  }
}
