import SwiftUI

nonisolated extension ShapeStyle where Self == Color {
  static var bg: Color { Color(day: 0xdbe8efff, night: 0x222c44ff) }
  static var surface: Color { Color(day: 0xf7fafbff, night: 0x2c3855ff) }
  static var recessed: Color { Color(day: 0xeaf2f6ff, night: 0x28334dff) }
  static var recessed2: Color { Color(day: 0xe3edf3ff, night: 0x253049ff) }
  static var line: Color { Color(day: 0xc5d6dfff, night: 0x3b4868ff) }
  static var hairline: Color { Color(day: 0xc5d6dfb3, night: 0x3b4868b3) }
  static var ink: Color { Color(day: 0x2f4157ff, night: 0xece9e2ff) }
  static var ink2: Color { Color(day: 0x4f6379ff, night: 0xaab1c7ff) }
  static var ink3: Color { Color(day: 0x6f8296ff, night: 0x8690abff) }
  static var placeholder: Color { Color(day: 0x5a6e83ff, night: 0x9da5bdff) }
  static var accent: Color { Color(day: 0x2f4157ff, night: 0xf3dba0ff) }
  static var accent2: Color { Color(day: 0x415266ff, night: 0xdcc897ff) }
  static var onAccent: Color { Color(day: 0xf7fafbff, night: 0x222c44ff) }
  static var onAccent2: Color { Color(day: 0xf7fafbb8, night: 0x222c44b8) }
  static var onAccentLine: Color { Color(day: 0xf7fafb40, night: 0x222c4440) }
  static var warm: Color { Color(day: 0xe58f6eff, night: 0xf3dba0ff) }
  static var danger: Color { Color(day: 0xa4452fff, night: 0xf2a99aff) }
  static var dangerTint: Color { Color(day: 0xf2efefff, night: 0x383f59ff) }
  static var dangerLine: Color { Color(day: 0xa4452f80, night: 0xf2a99a80) }
  static var flame: Color { Color(day: 0xd9714dff, night: 0xe58f6eff) }
  static var flameHeart: Color { Color(day: 0xf3c27aff, night: 0xf3dba0ff) }
  static var flameEye: Color { Color(day: 0x3b2a25ff, night: 0x2e211dff) }
  static var flameTint: Color { Color(day: 0xf3dad1ff, night: 0x564e5eff) }
  static var scrim: Color { Color(day: 0x141e2d47, night: 0x141e2d47) }
  static var veil: Color { Color(day: 0xdbe8efe0, night: 0x222c44e0) }
  static var edgeLight: Color { Color(day: 0xffffffe6, night: 0xffffff17) }
  static var edgeDark: Color { Color(day: 0x1e324b29, night: 0x00000061) }
  static var lift: Color { Color(day: 0x1e324b24, night: 0x00000057) }
  static var accentEdgeLight: Color { Color(day: 0xffffff33, night: 0xffffff8c) }
  static var accentEdgeDark: Color { Color(day: 0x00000061, night: 0x5a3c0066) }
  static var terminal: Color { Color(day: 0x161b26ff, night: 0x161b26ff) }
  static var onTerminal: Color { Color(day: 0xd8dde8ff, night: 0xd8dde8ff) }
  static var nookFrame: Color { Color(day: 0xf7fafbff, night: 0x3b4868ff) }
  static var nookLedge: Color { Color(day: 0xb7cbd6ff, night: 0x4c5a7eff) }
  static var nookWarm: Color { Color(day: 0xf3dad1ff, night: 0x564e5eff) }
  static var nookWarm2: Color { Color(day: 0xe6c3b6ff, night: 0x463f50ff) }
  static var nookSky: Color { Color(day: 0xcfe2ecff, night: 0x33466aff) }
  static var nookSky2: Color { Color(day: 0xb5cfddff, night: 0x293a5aff) }
  static var nookButter: Color { Color(day: 0xf6e6bdff, night: 0x5d5747ff) }
  static var nookButter2: Color { Color(day: 0xe8d198ff, night: 0x4c473aff) }
  static var nookLeaf: Color { Color(day: 0xd5e4d2ff, night: 0x3d5555ff) }
  static var nookLeaf2: Color { Color(day: 0xbcd2b8ff, night: 0x314646ff) }
  static var nookProp: Color { Color(day: 0x5f86a3ff, night: 0x8db0cdff) }
  static var nookProp2: Color { Color(day: 0x44657fff, night: 0x6a8dadff) }
  static var nookSheet: Color { Color(day: 0xfffdf8ff, night: 0xece9e2ff) }
  static var nookGold: Color { Color(day: 0xd9a441ff, night: 0xecc873ff) }
  static var nookGreen: Color { Color(day: 0x5b8a5cff, night: 0x8fbd8dff) }
  static var nookClay: Color { Color(day: 0xb9775dff, night: 0xc48a72ff) }
  static var letter: Color { Color(day: 0xfffdf8ff, night: 0x2c3855ff) }
  static var stamp: Color { Color(day: 0xf6e6bdff, night: 0x33466aff) }
  static var stamp2: Color { Color(day: 0xe8d198ff, night: 0xece9e2ff) }
  static var day: Color { Color(day: 0xf7fafbff, night: 0x3b4868ff) }
  static var onDay: Color { Color(day: 0xfffdf8ff, night: 0x222c44ff) }
  static var guest: Color { Color(day: 0xcfe2ecff, night: 0x33466aff) }
  static var guest2: Color { Color(day: 0xd5e4d2ff, night: 0x3d5555ff) }
}

nonisolated extension Font {
  static let lumkinTitle = custom("InstrumentSerif-Regular", size: 40, relativeTo: .largeTitle)
  static let lumkinTitle2 = custom("InstrumentSerif-Regular", size: 28, relativeTo: .title)
  static let lumkinLetter = custom("InstrumentSerif-Regular", size: 32, relativeTo: .title)
  static let lumkinLetter2 = custom("InstrumentSerif-Regular", size: 24, relativeTo: .title2)
  static let lumkinInitial = custom("InstrumentSerif-Regular", size: 21, relativeTo: .title2)
  static let lumkinDay = custom("InstrumentSerif-Regular", size: 37, relativeTo: .title)
  static let lumkinWeekday = custom("InstrumentSans-Regular", size: 11.5, relativeTo: .caption2)
  static let lumkinLead = custom("InstrumentSans-Regular", size: 17, relativeTo: .body)
  static let lumkinBody = custom("InstrumentSans-Regular", size: 16, relativeTo: .body)
  static let lumkinLabel = custom("InstrumentSans-Regular", size: 15, relativeTo: .subheadline)
  static let lumkinSmall = custom("InstrumentSans-Regular", size: 14, relativeTo: .footnote)
  static let lumkinNote = custom("InstrumentSans-Regular", size: 13, relativeTo: .caption)
}

nonisolated extension TimeInterval {
  static let press: TimeInterval = 0.14
  static let change: TimeInterval = 0.2
  static let arrive: TimeInterval = 0.3
  static let drawer: TimeInterval = 0.45
  static let wait: TimeInterval = 0.4
  static let tick: TimeInterval = 0.26
  static let spin: TimeInterval = 0.9
  static let sway: TimeInterval = 2.4
  static let lit: TimeInterval = 1.8
  static let undo: TimeInterval = 5
}

nonisolated extension UnitCurve {
  static let ease = bezier(
    startControlPoint: UnitPoint(x: 0.22, y: 0.9), endControlPoint: UnitPoint(x: 0.3, y: 1))
  static let easeDrawer = bezier(
    startControlPoint: UnitPoint(x: 0.32, y: 0.72), endControlPoint: UnitPoint(x: 0, y: 1))
}

nonisolated extension CGFloat {
  static let leadingTitle: CGFloat = 1.08
  static let leadingStacked: CGFloat = 1.3
  static let leadingMessage: CGFloat = 1.5
  static let leadingText: CGFloat = 1.6
  static let space4: CGFloat = 4
  static let space6: CGFloat = 6
  static let space8: CGFloat = 8
  static let space12: CGFloat = 12
  static let space16: CGFloat = 16
  static let space20: CGFloat = 20
  static let space24: CGFloat = 24
  static let space32: CGFloat = 32
  static let space64: CGFloat = 64
  static let cornerSmall: CGFloat = 6
  static let cornerControl: CGFloat = 10
  static let cornerCard: CGFloat = 16
  static let cornerBubble: CGFloat = 18
  static let cornerPill: CGFloat = 999
}
