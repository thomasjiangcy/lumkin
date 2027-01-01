import UIKit

enum ThisDevice {
  nonisolated static let caches = URL.cachesDirectory
  nonisolated static let temporary = URL.temporaryDirectory

  nonisolated static let textScale: CGFloat = 1

  static var model: String { UIDevice.current.model }

  static var reducesMotion: Bool { UIAccessibility.isReduceMotionEnabled }

  nonisolated static func jpeg(unpacking packed: Data) throws -> Data? {
    try NSKeyedUnarchiver.unarchivedObject(ofClass: UIImage.self, from: packed)?
      .jpegData(compressionQuality: 0.95)
  }
}
