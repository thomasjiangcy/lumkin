import CryptoKit
import Foundation

nonisolated struct SealingKey {
  static let shared = SealingKey(
    keychain: Keychain(
      service: "notifications", group: "\(Team.prefix)io.github.thomasjiangcy.lumkin.shared"))

  let keychain: Keychain

  func read() throws -> SymmetricKey? { try keychain.read().map { SymmetricKey(data: $0) } }

  func readOrMake() throws -> SymmetricKey {
    if let key = try read() { return key }

    let key = SymmetricKey(size: .bits256)
    try keychain.save(key.bytes)
    return key
  }

  func forget() throws { try keychain.forget() }
}

nonisolated enum Team {
  static let prefix =
    Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String ?? ""

  static var id: String? { prefix.isEmpty ? nil : String(prefix.dropLast()) }
}

nonisolated extension SymmetricKey {
  var bytes: Data { withUnsafeBytes { Data($0) } }
}
