import AppKit

enum ThisDevice {
  static var model: String { "Macintosh" }

  static var reducesMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  nonisolated static func jpeg(unpacking packed: Data) throws -> Data? {
    let picture = try NSKeyedUnarchiver.unarchivedObject(ofClass: NSImage.self, from: packed)

    return picture?.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?
      .representation(using: .jpeg, properties: [.compressionFactor: 0.95])
  }
}
