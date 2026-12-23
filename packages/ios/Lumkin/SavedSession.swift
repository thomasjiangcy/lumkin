import Foundation
import Security

nonisolated struct SavedSession {
  struct Failure: Error {
    let status: OSStatus
  }

  let service: String

  private var item: [CFString: Any] {
    [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
      kSecUseDataProtectionKeychain: true,
    ]
  }

  func read() throws -> Session? {
    var found: CFTypeRef?
    let status = SecItemCopyMatching(
      item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)

    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else {
      throw Failure(status: status)
    }
    return try JSONDecoder().decode(Session.self, from: data)
  }

  func save(_ session: Session) throws {
    try forget()
    let added: [CFString: Any] = [
      kSecValueData: try JSONEncoder().encode(session),
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemAdd(item.merging(added) { $1 } as CFDictionary, nil)

    if status != errSecSuccess { throw Failure(status: status) }
  }

  func forget() throws {
    let status = SecItemDelete(item as CFDictionary)

    if status != errSecSuccess, status != errSecItemNotFound { throw Failure(status: status) }
  }
}
