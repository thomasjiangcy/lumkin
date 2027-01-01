import Foundation
import Security

nonisolated struct Keychain {
  struct Failure: Error {
    let status: OSStatus
  }

  let service: String
  var group: String?

  private var item: [CFString: Any] {
    var item: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
    ]
    #if !os(macOS)
      item[kSecUseDataProtectionKeychain] = true
    #endif
    item[kSecAttrAccessGroup] = group
    return item
  }

  func read() throws -> Data? {
    var found: CFTypeRef?
    let status = SecItemCopyMatching(
      item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)

    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else {
      throw Failure(status: status)
    }
    return data
  }

  func save(_ secret: Data) throws {
    try forget()
    let added: [CFString: Any] = [
      kSecValueData: secret,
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
