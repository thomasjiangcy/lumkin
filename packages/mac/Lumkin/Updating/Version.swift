import Foundation

nonisolated struct Version: Comparable {
  static let oldestLumkin = Version("0.32.0")
  static let written =
    Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
  static let app = Version(written)

  private let numbers: [Int]

  init?(_ written: String) {
    guard let found = written.wholeMatch(of: /(\d+)\.(\d+)\.(\d+)/), written != "0.0.0" else {
      return nil
    }
    numbers = [found.1, found.2, found.3].compactMap { Int($0) }
  }

  static func < (one: Version, other: Version) -> Bool {
    one.numbers.lexicographicallyPrecedes(other.numbers)
  }
}
