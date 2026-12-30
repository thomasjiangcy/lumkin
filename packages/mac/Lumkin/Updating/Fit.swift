import Observation

@Observable final class Fit {
  enum Problem: Equatable {
    case appIsOld
    case lumkinIsOld(canUpdate: Bool, release: ReleaseNotice?)

    fileprivate var isBeingSolved: Bool {
      if case .lumkinIsOld(_, let release?) = self { release.step == .updating } else { false }
    }
  }

  private(set) var problem: Problem?

  @ObservationIgnored private let app: Version?
  @ObservationIgnored private let oldestLumkin: Version?

  init(app: Version? = .app, oldestLumkin: Version? = .oldestLumkin) {
    self.app = app
    self.oldestLumkin = oldestLumkin
  }

  func follow(_ lumkin: LiveLumkin, on server: LumkinServer) async {
    for await times in Observations({ lumkin.timesReached }) where times > 0 {
      await check(server)
      while let problem, !Task.isCancelled {
        try? await Task.sleep(for: .seconds(problem.isBeingSolved ? 2 : 10))
        await check(server)
      }
    }
  }

  func check(_ server: LumkinServer) async {
    if let told = try? await server.version() { problem = problem(with: told) }
  }

  func problem(with lumkin: LumkinVersion) -> Problem? {
    if let app, let oldest = Version(lumkin.oldestApp), app < oldest { return .appIsOld }
    if let oldestLumkin, let running = Version(lumkin.version), running < oldestLumkin {
      return .lumkinIsOld(canUpdate: lumkin.canUpdate, release: lumkin.release)
    }
    return nil
  }
}
