import Foundation
import Observation

@Observable final class Updates {
  private(set) var isLooking = false
  private(set) var hasFailed = false
  private(set) var isOverdue = false

  private var install: (() -> Void)?

  @ObservationIgnored var look: (() -> Void)?
  @ObservationIgnored var beforeInstalling: () -> Void = {}
  @ObservationIgnored private var isWanted = false

  var isReady: Bool { install != nil }

  func update() {
    hasFailed = false
    if install != nil { return installNow() }
    guard let look else { return hasFailed = true }

    isWanted = true
    isLooking = true
    look()
  }

  func found(_ install: @escaping () -> Void) {
    self.install = install
    if isWanted { installNow() }
  }

  func hasLooked() {
    guard isLooking else { return }

    isLooking = false
    hasFailed = isWanted && !isReady
    isWanted = false
  }

  func installOnce(
    quietFor quiet: Duration = .seconds(60), overdueAfter: Duration = .seconds(60 * 60),
    checkingEvery often: Duration = .seconds(5), isQuiet: @escaping () -> Bool
  ) async {
    for await isReady in Observations({ self.isReady }) where isReady {
      let foundAt = ContinuousClock.now
      var quietSince: ContinuousClock.Instant?

      while !Task.isCancelled {
        let now = ContinuousClock.now
        quietSince = isQuiet() ? quietSince ?? now : nil
        if let quietSince, quietSince.duration(to: now) >= quiet { return installNow() }
        if foundAt.duration(to: now) >= overdueAfter { isOverdue = true }
        try? await Task.sleep(for: often)
      }
    }
  }

  private func installNow() {
    beforeInstalling()
    install?()
  }
}
