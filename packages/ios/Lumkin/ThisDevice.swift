import UIKit

enum ThisDevice {
  static var model: String { UIDevice.current.model }

  static var reducesMotion: Bool { UIAccessibility.isReduceMotionEnabled }

  nonisolated static func jpeg(unpacking packed: Data) throws -> Data? {
    try NSKeyedUnarchiver.unarchivedObject(ofClass: UIImage.self, from: packed)?
      .jpegData(compressionQuality: 0.95)
  }
}
