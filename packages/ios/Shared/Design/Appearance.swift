import Observation
import SwiftUI
import Synchronization

nonisolated struct Appearance: Codable, Equatable {
  struct Shades: Codable, Equatable {
    let light: String
    let dark: String
  }

  struct Colours: Codable, Equatable {
    let flame: Shades
    let heart: Shades
    let eye: Shades
    let tint: Shades
  }

  struct Worn: Codable, Equatable {
    var behind: String?
    var markings: String?
    var front: String?
  }

  var name: String?
  var colours: Colours?
  var worn: Worn?
}

nonisolated struct FlameColours {
  var flame = Color.flame
  var heart = Color.flameHeart
  var eye = Color.flameEye
  var tint = Color.flameTint

  init() {}

  init?(_ colours: Appearance.Colours) {
    guard let flame = Color(colours.flame), let heart = Color(colours.heart),
      let eye = Color(colours.eye), let tint = Color(colours.tint)
    else { return nil }

    self.flame = flame
    self.heart = heart
    self.eye = eye
    self.tint = tint
  }
}

nonisolated final class KeptAppearance: Observable, Sendable {
  private struct Kept {
    var appearance = Appearance()
    var colours = FlameColours()

    init(_ appearance: Appearance?) {
      self.appearance = appearance ?? Appearance()
      colours = appearance?.colours.flatMap(FlameColours.init) ?? FlameColours()
    }
  }

  private static let current = KeptAppearance()
  private static let key = "appearance"
  private let changes = ObservationRegistrar()
  private let kept: Mutex<Kept>

  private init() {
    let saved = UserDefaults.standard.data(forKey: Self.key)
    kept = Mutex(Kept(saved.flatMap { try? JSONDecoder().decode(Appearance.self, from: $0) }))
  }

  private var now: Kept {
    changes.access(self, keyPath: \.now)
    return kept.withLock { $0 }
  }

  static var chosen: Appearance { current.now.appearance }

  static var name: String { chosen.name ?? "Lumkin" }

  static var colours: FlameColours { current.now.colours }

  static func follow(_ appearance: Appearance?) {
    let next = Kept(appearance)
    guard next.appearance != current.kept.withLock({ $0.appearance }) else { return }

    current.changes.withMutation(of: current, keyPath: \.now) {
      current.kept.withLock { $0 = next }
    }
    UserDefaults.standard.set(try? JSONEncoder().encode(next.appearance), forKey: key)
  }
}

nonisolated extension Color {
  fileprivate init?(_ shades: Appearance.Shades) {
    guard let day = Self.rgba(shades.light), let night = Self.rgba(shades.dark) else { return nil }

    self.init(day: day, night: night)
  }

  private static func rgba(_ hex: String) -> UInt32? {
    guard hex.count == 7, hex.hasPrefix("#") else { return nil }

    return UInt32(hex.dropFirst(), radix: 16).map { $0 << 8 | 0xff }
  }
}
