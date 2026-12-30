import Observation

@Observable final class Fit {
  enum Problem: Equatable {
    case appIsOld
    case lumkinIsOld(canUpdate: Bool, release: ReleaseNotice?)
  }

  private(set) var problem: Problem?

  @ObservationIgnored private let app: Version?
  @ObservationIgnored private let oldestLumkin: Version?

  init(app: Version? = .app, oldestLumkin: Version? = .oldestLumkin) {
    self.app = app
    self.oldestLumkin = oldestLumkin
  }

  func follow(_ lumkin: LiveLumkin, on server: LumkinServer) async {
    for await connection in Observations({ lumkin.connection }) {
      if connection != .connecting { await check(server) }
      while problem != nil, !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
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
