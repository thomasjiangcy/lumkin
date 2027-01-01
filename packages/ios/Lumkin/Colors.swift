import SwiftUI

typealias DeviceColor = UIColor
typealias DeviceFont = UIFont

nonisolated extension Color {
  init(day: UInt32, night: UInt32) {
    self.init(
      uiColor: UIColor { UIColor(rgba: $0.userInterfaceStyle == .dark ? night : day) })
  }
}

nonisolated extension UIColor {
  fileprivate convenience init(rgba: UInt32) {
    let part = { (shift: UInt32) in CGFloat(rgba >> shift & 0xff) / 255 }

    self.init(red: part(24), green: part(16), blue: part(8), alpha: part(0))
  }
}
