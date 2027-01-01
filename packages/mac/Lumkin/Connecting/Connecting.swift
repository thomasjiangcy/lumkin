import Foundation
import Observation

@Observable final class Connecting {
  enum Step: Equatable {
    case writing
    case asked(ServerAddress)
    case checking(ServerAddress)
    case approving(URL)
    case finishing
  }

  enum Problem: CaseIterable {
    case notAnAddress, unreachable, older, refused, signedOut
  }

  private struct Request {
    let address: ServerAddress
    let verifier = ProofKey.random()
    let state = ProofKey.random()

    var page: URL {
      address.url.appending(path: "connect-app").appending(queryItems: [
        URLQueryItem(name: "challenge", value: ProofKey.challenge(for: verifier)),
        URLQueryItem(name: "state", value: state),
      ])
    }
  }

  var written = ""
  private(set) var step = Step.writing
  private(set) var problem: Problem?

  @ObservationIgnored private let account: Account
  @ObservationIgnored private let show: (URL) -> Void
  @ObservationIgnored private var request: Request?
  @ObservationIgnored private var working: Task<Void, Never>?

  init(account: Account, show: @escaping (URL) -> Void) {
    self.account = account
    self.show = show
  }

  func open(_ link: AppLink) {
    guard account.session == nil else { return }

    switch link {
    case .connect(let address):
      guard isIdle else { return }
      problem = nil
      written = ""
      step = .asked(address)
    case .connected(let code, let state):
      guard let request, request.state == state else { return }
      finish(request, with: code)
    case .shared: return
    }
  }

  func connect() {
    switch step {
    case .asked(let address): check(address)
    case .writing:
      guard let address = ServerAddress(written: written) else { return problem = .notAnAddress }
      check(address)
    default: return
    }
  }

  func showAgain() {
    if case .approving(let page) = step { show(page) }
  }

  func cancel() {
    working?.cancel()
    request = nil
    problem = nil
    step = .writing
  }

  func say(_ problem: Problem) {
    cancel()
    self.problem = problem
  }

  private var isIdle: Bool {
    switch step {
    case .writing, .asked: true
    default: false
    }
  }

  private func check(_ address: ServerAddress) {
    problem = nil
    step = .checking(address)
    working = Task {
      do {
        _ = try await LumkinServer.connect(
          to: address, with: ProofKey.random(), proving: ProofKey.random(),
          on: ThisDevice.model)
        fail(.refused, from: address)
      } catch LumkinServer.Failure.codeRefused {
        approve(Request(address: address))
      } catch LumkinServer.Failure.unexpected(status: 401) {
        fail(.older, from: address)
      } catch {
        fail(.unreachable, from: address)
      }
    }
  }

  private func approve(_ request: Request) {
    guard !Task.isCancelled else { return }

    self.request = request
    step = .approving(request.page)
    show(request.page)
  }

  private func finish(_ request: Request, with code: String) {
    step = .finishing
    self.request = nil
    working = Task {
      do {
        try await account.enter(
          LumkinServer.connect(
            to: request.address, with: code, proving: request.verifier, on: ThisDevice.model))
        cancel()
      } catch LumkinServer.Failure.codeRefused {
        fail(.refused, from: request.address)
      } catch is Keychain.Failure {
        fail(.refused, from: request.address)
      } catch {
        fail(.unreachable, from: request.address)
      }
    }
  }

  private func fail(_ problem: Problem, from address: ServerAddress) {
    guard !Task.isCancelled else { return }

    written = address.name
    say(problem)
  }
}

nonisolated extension ServerAddress {
  init?(written: String) {
    let address = written.trimmingCharacters(in: .whitespacesAndNewlines)
    let isLocal = address.prefix { !":/".contains($0) } == "localhost"

    self.init(address.contains("://") ? address : "\(isLocal ? "http" : "https")://\(address)")
  }
}
