import Foundation

nonisolated struct SavedSession {
  private let keychain: Keychain

  init(service: String) { keychain = Keychain(service: service) }

  func read() throws -> Session? {
    try keychain.read().map { try JSONDecoder().decode(Session.self, from: $0) }
  }

  func save(_ session: Session) throws { try keychain.save(JSONEncoder().encode(session)) }

  func forget() throws { try keychain.forget() }
}
