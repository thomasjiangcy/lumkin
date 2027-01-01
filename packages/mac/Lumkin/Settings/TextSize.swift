import Foundation
import Observation

nonisolated final class TextSize: Observable, Sendable {
  static let scales = [0.85, 1, 1.15, 1.3, 1.5, 1.75]

  private static let current = TextSize()
  private static let key = "text-size"
  private static let usual = 1
  private let changes = ObservationRegistrar()

  private var step: Int {
    changes.access(self, keyPath: \.step)
    return UserDefaults.standard.object(forKey: Self.key) as? Int ?? Self.usual
  }

  static var scale: CGFloat { scales.indices.contains(current.step) ? scales[current.step] : 1 }

  static var canGrow: Bool { current.step < scales.count - 1 }
  static var canShrink: Bool { current.step > 0 }
  static var isUsual: Bool { current.step == usual }

  static func grow() { if canGrow { set(current.step + 1) } }
  static func shrink() { if canShrink { set(current.step - 1) } }
  static func reset() { set(usual) }

  private static func set(_ step: Int) {
    current.changes.withMutation(of: current, keyPath: \.step) {
      UserDefaults.standard.set(step == usual ? nil : step, forKey: key)
    }
  }
}
