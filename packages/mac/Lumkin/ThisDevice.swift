import AppKit

enum ThisDevice {
  nonisolated static let caches = own(.cachesDirectory)
  nonisolated static let temporary = own(.temporaryDirectory)

  nonisolated static var textScale: CGFloat { TextSize.scale }

  static var model: String { "Macintosh" }

  static var reducesMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  nonisolated private static func own(_ directory: URL) -> URL {
    directory.appending(path: Bundle.main.bundleIdentifier ?? "Lumkin")
  }

  nonisolated static func jpeg(unpacking packed: Data) throws -> Data? {
    let picture = try NSKeyedUnarchiver.unarchivedObject(ofClass: NSImage.self, from: packed)

    return picture?.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?
      .representation(using: .jpeg, properties: [.compressionFactor: 0.95])
  }
}
