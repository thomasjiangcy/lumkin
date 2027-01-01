import SwiftUI

typealias DeviceColor = NSColor
typealias DeviceFont = NSFont

nonisolated extension Color {
  init(day: UInt32, night: UInt32) {
    self.init(
      nsColor: NSColor(name: nil) {
        NSColor(rgba: $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? night : day)
      })
  }
}

nonisolated extension NSColor {
  fileprivate convenience init(rgba: UInt32) {
    let part = { (shift: UInt32) in CGFloat(rgba >> shift & 0xff) / 255 }

    self.init(srgbRed: part(24), green: part(16), blue: part(8), alpha: part(0))
  }
}

nonisolated extension NSFont {
  var lineHeight: CGFloat { ascender - descender + leading }
}
