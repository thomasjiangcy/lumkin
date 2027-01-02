import CryptoKit
import DeviceCheck
import Foundation

enum AppAttest {
  static var prove: RelayAddress.Prove? {
    #if DEBUG
      return nil
    #else
      guard DCAppAttestService.shared.isSupported else { return nil }

      return { text in
        let service = DCAppAttestService.shared
        let key = try await service.generateKey()
        let proof = try await service.attestKey(
          key, clientDataHash: Data(SHA256.hash(data: Data(text.utf8))))

        return PushRelay.Proof(key: key, proof: proof)
      }
    #endif
  }
}
