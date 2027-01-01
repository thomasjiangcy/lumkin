import Foundation
import Observation

nonisolated final class Language: Observable, Sendable {
  private static let current = Language()
  private static let key = "language"
  private let changes = ObservationRegistrar()

  private var chosen: String? {
    changes.access(self, keyPath: \.chosen)
    return UserDefaults.standard.string(forKey: Self.key)
  }

  static var chosen: String? { current.chosen }

  static func follow(_ language: String?) {
    guard language != chosen else { return }

    current.changes.withMutation(of: current, keyPath: \.chosen) {
      UserDefaults.standard.set(language, forKey: key)
    }
  }

  static var locale: Locale { chosen.map { locale(speaking: $0) } ?? .autoupdatingCurrent }

  static func locale(speaking language: String, in place: Locale = .current) -> Locale {
    var parts = Locale.Components(locale: place)
    parts.languageComponents = Locale.Language.Components(identifier: language)
    parts.languageComponents.region = place.region
    parts.hourCycle = place.hourCycle
    return Locale(components: parts)
  }
}

nonisolated extension String {
  init(words: LocalizedStringResource) {
    var words = words
    words.locale = Language.locale
    self.init(localized: words)
  }
}

nonisolated extension Calendar {
  static var spoken: Calendar {
    var calendar = Calendar.current
    calendar.locale = Language.locale
    return calendar
  }
}
