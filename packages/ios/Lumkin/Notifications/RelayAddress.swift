import Foundation

final class RelayAddress {
  typealias Prove = (_ text: String) async throws -> PushRelay.Proof

  private nonisolated struct Kept: Codable {
    let token: String
    let address: String
    var isGiven = false
  }

  private let relay: PushRelay
  private let prove: Prove?
  private let keychain: Keychain
  private var isRefused = false
  private var registering: (token: String, address: Task<String?, any Error>)?

  private static let longestWait = Duration.seconds(15 * 60)

  init(
    relay: PushRelay = .lumkin, prove: Prove?,
    keychain: Keychain = Keychain(service: "relay-address")
  ) {
    self.relay = relay
    self.prove = prove
    self.keychain = keychain
  }

  var isPossible: Bool { prove != nil && !isRefused }

  func isGiven(for token: String) -> Bool { kept(for: token)?.isGiven ?? false }

  func address(for token: String) async throws -> String? {
    if let kept = kept(for: token) { return kept.address }
    guard let prove, !isRefused else { return nil }

    if let registering, registering.token == token { return try await registering.address.value }

    registering?.address.cancel()
    let address = Task { try await register(token, proving: prove) }
    registering = (token, address)
    return try await address.value
  }

  func given(for token: String) throws { try mark(token, isGiven: true) }

  func takenBack(for token: String) throws { try mark(token, isGiven: false) }

  func forget() throws {
    registering?.address.cancel()
    registering = nil
    try keychain.forget()
  }

  private func register(_ token: String, proving prove: @escaping Prove) async throws -> String? {
    var wait = Duration.seconds(1)

    while true {
      do {
        let address = try await relay.register(token, proving: prove)
        try Task.checkCancellation()
        try keep(Kept(token: token, address: address))
        registering = nil
        return address
      } catch PushRelay.Failure.notGenuine {
        try Task.checkCancellation()
        isRefused = true
        registering = nil
        return nil
      } catch {
        try await Task.sleep(for: wait)
        wait = min(wait * 2, Self.longestWait)
      }
    }
  }

  private func mark(_ token: String, isGiven: Bool) throws {
    guard var kept = kept(for: token), kept.isGiven != isGiven else { return }

    kept.isGiven = isGiven
    try keep(kept)
  }

  private func kept(for token: String) -> Kept? {
    guard let saved = try? keychain.read(),
      let kept = try? JSONDecoder().decode(Kept.self, from: saved), kept.token == token
    else { return nil }

    return kept
  }

  private func keep(_ kept: Kept) throws { try keychain.save(JSONEncoder().encode(kept)) }
}
