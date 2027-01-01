import Foundation

nonisolated extension String {
  var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

  var isBlank: Bool { trimmed.isEmpty }

  var uppercasedFirst: String { prefix(1).uppercased() + dropFirst() }
}
