import Foundation
import OSLog
import Sparkle

final class Updater: NSObject, SPUUpdaterDelegate {
  private let updates: Updates
  private var sparkle: SPUUpdater?
  private static let log = Logger(subsystem: "io.github.thomasjiangcy.lumkin", category: "updates")

  init(telling updates: Updates) {
    self.updates = updates
    super.init()
  }

  func start() {
    let sparkle = SPUUpdater(
      hostBundle: .main, applicationBundle: .main,
      userDriver: SPUStandardUserDriver(hostBundle: .main, delegate: nil), delegate: self)

    do {
      try sparkle.start()
      self.sparkle = sparkle
      updates.look = { sparkle.checkForUpdatesInBackground() }
    } catch {
      Self.log.error("Couldn't start looking for updates: \(error, privacy: .public)")
    }
  }

  func updater(
    _ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem,
    immediateInstallationBlock install: @escaping () -> Void
  ) -> Bool {
    updates.found(install)
    return true
  }

  func updater(
    _ updater: SPUUpdater, didFinishUpdateCycleFor check: SPUUpdateCheck, error: (any Error)?
  ) {
    updates.hasLooked()
  }
}
