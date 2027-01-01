import Foundation

enum Scrollbars {
  private static let setting = "AppleShowScrollBars"

  static func hideUnlessScrolling() {
    let store = UserDefaults.standard
    let chosen = store.persistentDomain(forName: UserDefaults.globalDomain)?[setting] as? String
    store.set(shown(whenChosen: chosen), forKey: setting)
  }

  static func shown(whenChosen chosen: String?) -> String? {
    chosen == "Always" ? nil : "WhenScrolling"
  }
}
