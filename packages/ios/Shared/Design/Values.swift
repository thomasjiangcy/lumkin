import SwiftUI

nonisolated extension ShapeStyle where Self == Color {
  static var bg: Color { KeptColors.bg }
  static var surface: Color { KeptColors.surface }
  static var recessed: Color { KeptColors.recessed }
  static var recessed2: Color { KeptColors.recessed2 }
  static var line: Color { KeptColors.line }
  static var hairline: Color { KeptColors.hairline }
  static var ink: Color { KeptColors.ink }
  static var ink2: Color { KeptColors.ink2 }
  static var ink3: Color { KeptColors.ink3 }
  static var placeholder: Color { KeptColors.placeholder }
  static var accent: Color { KeptColors.accent }
  static var accent2: Color { KeptColors.accent2 }
  static var onAccent: Color { KeptColors.onAccent }
  static var onAccent2: Color { KeptColors.onAccent2 }
  static var onAccentLine: Color { KeptColors.onAccentLine }
  static var warm: Color { KeptColors.warm }
  static var danger: Color { KeptColors.danger }
  static var dangerTint: Color { KeptColors.dangerTint }
  static var dangerLine: Color { KeptColors.dangerLine }
  static var flame: Color { KeptColors.flame }
  static var flameHeart: Color { KeptColors.flameHeart }
  static var flameEye: Color { KeptColors.flameEye }
  static var flameTint: Color { KeptColors.flameTint }
  static var scrim: Color { KeptColors.scrim }
  static var veil: Color { KeptColors.veil }
  static var edgeLight: Color { KeptColors.edgeLight }
  static var edgeDark: Color { KeptColors.edgeDark }
  static var lift: Color { KeptColors.lift }
  static var accentEdgeLight: Color { KeptColors.accentEdgeLight }
  static var accentEdgeDark: Color { KeptColors.accentEdgeDark }
  static var terminal: Color { KeptColors.terminal }
  static var onTerminal: Color { KeptColors.onTerminal }
  static var desk: Color { KeptColors.desk }
  static var desk2: Color { KeptColors.desk2 }
  static var goggles: Color { KeptColors.goggles }
  static var nookFrame: Color { KeptColors.nookFrame }
  static var nookLedge: Color { KeptColors.nookLedge }
  static var nookWarm: Color { KeptColors.nookWarm }
  static var nookWarm2: Color { KeptColors.nookWarm2 }
  static var nookSky: Color { KeptColors.nookSky }
  static var nookSky2: Color { KeptColors.nookSky2 }
  static var nookButter: Color { KeptColors.nookButter }
  static var nookButter2: Color { KeptColors.nookButter2 }
  static var nookLeaf: Color { KeptColors.nookLeaf }
  static var nookLeaf2: Color { KeptColors.nookLeaf2 }
  static var nookProp: Color { KeptColors.nookProp }
  static var nookProp2: Color { KeptColors.nookProp2 }
  static var nookSheet: Color { KeptColors.nookSheet }
  static var nookGold: Color { KeptColors.nookGold }
  static var nookGreen: Color { KeptColors.nookGreen }
  static var nookClay: Color { KeptColors.nookClay }
  static var letter: Color { KeptColors.letter }
  static var stamp: Color { KeptColors.stamp }
  static var stamp2: Color { KeptColors.stamp2 }
  static var day: Color { KeptColors.day }
  static var dayTop: Color { KeptColors.dayTop }
  static var onDay: Color { KeptColors.onDay }
  static var guest: Color { KeptColors.guest }
  static var guest2: Color { KeptColors.guest2 }
}

nonisolated private enum KeptColors {
  static let bg = Color(day: 0xdbe8efff, night: 0x222c44ff)
  static let surface = Color(day: 0xf7fafbff, night: 0x2c3855ff)
  static let recessed = Color(day: 0xeaf2f6ff, night: 0x28334dff)
  static let recessed2 = Color(day: 0xe3edf3ff, night: 0x253049ff)
  static let line = Color(day: 0xc5d6dfff, night: 0x3b4868ff)
  static let hairline = Color(day: 0xc5d6dfb3, night: 0x3b4868b3)
  static let ink = Color(day: 0x2f4157ff, night: 0xece9e2ff)
  static let ink2 = Color(day: 0x4f6379ff, night: 0xaab1c7ff)
  static let ink3 = Color(day: 0x6f8296ff, night: 0x8690abff)
  static let placeholder = Color(day: 0x5a6e83ff, night: 0x9da5bdff)
  static let accent = Color(day: 0x2f4157ff, night: 0xf3dba0ff)
  static let accent2 = Color(day: 0x415266ff, night: 0xdcc897ff)
  static let onAccent = Color(day: 0xf7fafbff, night: 0x222c44ff)
  static let onAccent2 = Color(day: 0xf7fafbb8, night: 0x222c44b8)
  static let onAccentLine = Color(day: 0xf7fafb40, night: 0x222c4440)
  static let warm = Color(day: 0xe58f6eff, night: 0xf3dba0ff)
  static let danger = Color(day: 0xa4452fff, night: 0xf2a99aff)
  static let dangerTint = Color(day: 0xf2efefff, night: 0x383f59ff)
  static let dangerLine = Color(day: 0xa4452f80, night: 0xf2a99a80)
  static let flame = Color(day: 0xd9714dff, night: 0xe58f6eff)
  static let flameHeart = Color(day: 0xf3c27aff, night: 0xf3dba0ff)
  static let flameEye = Color(day: 0x3b2a25ff, night: 0x2e211dff)
  static let flameTint = Color(day: 0xf3dad1ff, night: 0x564e5eff)
  static let scrim = Color(day: 0x141e2d47, night: 0x141e2d47)
  static let veil = Color(day: 0xdbe8efe0, night: 0x222c44e0)
  static let edgeLight = Color(day: 0xffffffe6, night: 0xffffff17)
  static let edgeDark = Color(day: 0x1e324b29, night: 0x00000061)
  static let lift = Color(day: 0x1e324b24, night: 0x00000057)
  static let accentEdgeLight = Color(day: 0xffffff33, night: 0xffffff8c)
  static let accentEdgeDark = Color(day: 0x00000061, night: 0x5a3c0066)
  static let terminal = Color(day: 0x161b26ff, night: 0x161b26ff)
  static let onTerminal = Color(day: 0xd8dde8ff, night: 0xd8dde8ff)
  static let desk = Color(day: 0x1a2135ff, night: 0x1a2135ff)
  static let desk2 = Color(day: 0x242d46ff, night: 0x242d46ff)
  static let goggles = Color(day: 0xcfe2ec66, night: 0xcfe2ec66)
  static let nookFrame = Color(day: 0xf7fafbff, night: 0x3b4868ff)
  static let nookLedge = Color(day: 0xb7cbd6ff, night: 0x4c5a7eff)
  static let nookWarm = Color(day: 0xf3dad1ff, night: 0x564e5eff)
  static let nookWarm2 = Color(day: 0xe6c3b6ff, night: 0x463f50ff)
  static let nookSky = Color(day: 0xcfe2ecff, night: 0x33466aff)
  static let nookSky2 = Color(day: 0xb5cfddff, night: 0x293a5aff)
  static let nookButter = Color(day: 0xf6e6bdff, night: 0x5d5747ff)
  static let nookButter2 = Color(day: 0xe8d198ff, night: 0x4c473aff)
  static let nookLeaf = Color(day: 0xd5e4d2ff, night: 0x3d5555ff)
  static let nookLeaf2 = Color(day: 0xbcd2b8ff, night: 0x314646ff)
  static let nookProp = Color(day: 0x5f86a3ff, night: 0x8db0cdff)
  static let nookProp2 = Color(day: 0x44657fff, night: 0x6a8dadff)
  static let nookSheet = Color(day: 0xfffdf8ff, night: 0xece9e2ff)
  static let nookGold = Color(day: 0xd9a441ff, night: 0xecc873ff)
  static let nookGreen = Color(day: 0x5b8a5cff, night: 0x8fbd8dff)
  static let nookClay = Color(day: 0xb9775dff, night: 0xc48a72ff)
  static let letter = Color(day: 0xfffdf8ff, night: 0x2c3855ff)
  static let stamp = Color(day: 0xf6e6bdff, night: 0x33466aff)
  static let stamp2 = Color(day: 0xe8d198ff, night: 0xece9e2ff)
  static let day = Color(day: 0xf7fafbff, night: 0x3b4868ff)
  static let dayTop = Color(day: 0xd9714dff, night: 0xe58f6eff)
  static let onDay = Color(day: 0xfffdf8ff, night: 0x222c44ff)
  static let guest = Color(day: 0xcfe2ecff, night: 0x33466aff)
  static let guest2 = Color(day: 0xd5e4d2ff, night: 0x3d5555ff)
}

nonisolated extension Font {
  static var lumkinTitle: Font {
    custom("InstrumentSerif-Regular", size: 40 * ThisDevice.textScale, relativeTo: .largeTitle)
  }
  static var lumkinTitle2: Font {
    custom("InstrumentSerif-Regular", size: 28 * ThisDevice.textScale, relativeTo: .title)
  }
  static var lumkinLetter: Font {
    custom("InstrumentSerif-Regular", size: 32 * ThisDevice.textScale, relativeTo: .title)
  }
  static var lumkinLetter2: Font {
    custom("InstrumentSerif-Regular", size: 24 * ThisDevice.textScale, relativeTo: .title2)
  }
  static var lumkinInitial: Font {
    custom("InstrumentSerif-Regular", size: 21 * ThisDevice.textScale, relativeTo: .title2)
  }
  static var lumkinDay: Font {
    custom("InstrumentSerif-Regular", size: 37, relativeTo: .title)
  }
  static var lumkinWeekday: Font {
    custom("InstrumentSans-Regular", size: 11.5, relativeTo: .caption2)
  }
  static var lumkinLead: Font {
    custom("InstrumentSans-Regular", size: 17 * ThisDevice.textScale, relativeTo: .body)
  }
  static var lumkinBody: Font {
    custom("InstrumentSans-Regular", size: 16 * ThisDevice.textScale, relativeTo: .body)
  }
  static var lumkinLabel: Font {
    custom("InstrumentSans-Regular", size: 15 * ThisDevice.textScale, relativeTo: .subheadline)
  }
  static var lumkinSmall: Font {
    custom("InstrumentSans-Regular", size: 14 * ThisDevice.textScale, relativeTo: .footnote)
  }
  static var lumkinNote: Font {
    custom("InstrumentSans-Regular", size: 13 * ThisDevice.textScale, relativeTo: .caption)
  }
}

nonisolated extension TimeInterval {
  static let press: TimeInterval = 0.14
  static let leave: TimeInterval = 0.14
  static let change: TimeInterval = 0.2
  static let arrive: TimeInterval = 0.3
  static let drawer: TimeInterval = 0.45
  static let follow: TimeInterval = 0.4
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
  static let easeFollow = bezier(
    startControlPoint: UnitPoint(x: 0.77, y: 0), endControlPoint: UnitPoint(x: 0.175, y: 1))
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
