import SwiftUI
import Testing

@testable import Lumkin

@Test(arguments: ["InstrumentSerif-Regular", "InstrumentSans-Regular"])
func loadsItsFonts(name: String) {
  #expect(UIFont(name: name, size: 16) != nil)
}

@Test func aColourIsTheSameEachTimeItIsRead() {
  let ink = Color.ink

  #expect(Color.ink == ink)
  #expect(Color.ink != Color.ink2)
}

@Test(arguments: [(UIUserInterfaceStyle.light, 0x2f4157), (.dark, 0xece9e2)])
func aColourFollowsDayAndNight(style: UIUserInterfaceStyle, expected: Int) {
  var (red, green, blue) = (CGFloat.zero, CGFloat.zero, CGFloat.zero)
  UIColor(.ink).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
    .getRed(&red, green: &green, blue: &blue, alpha: nil)

  let shown = [red, green, blue].reduce(0) { $0 << 8 | Int(($1 * 255).rounded()) }
  #expect(shown == expected)
}
