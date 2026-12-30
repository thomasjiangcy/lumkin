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
  @ObservationIgnored private let patience: Duration

  init(patience: Duration = .seconds(20)) { self.patience = patience }

  var isReady: Bool { install != nil }

  func update() {
    hasFailed = false
    isWanted = true
    isLooking = true
    if isReady {
      installNow()
    } else if let look {
      look()
    } else {
      hasLooked()
    }
  }

  func found(_ install: @escaping () -> Void) {
    self.install = install
    if isWanted { installNow() }
  }

  func hasLooked() {
    install = nil
    isOverdue = false
    guard isLooking else { return }

    isLooking = false
    hasFailed = isWanted
    isWanted = false
  }

  func installOnce(
    quietFor quiet: Duration = .seconds(60), overdueAfter: Duration = .seconds(60 * 60),
    checkingEvery often: Duration = .seconds(5), isQuiet: @escaping () -> Bool
  ) async {
    for await isReady in Observations({ self.isReady }) where isReady {
      let foundAt = ContinuousClock.now
      var quietSince: ContinuousClock.Instant?

      while self.isReady, !Task.isCancelled {
        let now = ContinuousClock.now
        quietSince = isQuiet() ? quietSince ?? now : nil
        if let since = quietSince, since.duration(to: now) >= quiet {
          installNow()
          quietSince = nil
        }
        if foundAt.duration(to: now) >= overdueAfter { isOverdue = true }
        try? await Task.sleep(for: often)
      }
    }
  }

  private func giveUp() async {
    try? await Task.sleep(for: patience)
    isLooking = false
    hasFailed = true
    isWanted = false
  }

  private func installNow() {
    beforeInstalling()
    install?()
    if isWanted { Task { await giveUp() } }
  }
}
