import SwiftUI

nonisolated extension Animation {
  static let press = timingCurve(.ease, duration: .press)
  static let change = timingCurve(.ease, duration: .change)
  static let arrive = timingCurve(.ease, duration: .arrive)
}

extension AnyTransition {
  static func rise(still: Bool) -> AnyTransition {
    .asymmetric(
      insertion: still ? .opacity.animation(.arrive) : .opacity.combined(with: .offset(y: 10)),
      removal: .identity)
  }
}

struct QuietPress: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .opacity(configuration.isPressed ? 0.6 : 1)
      .animation(.press, value: configuration.isPressed)
  }
}

extension ButtonStyle where Self == QuietPress {
  static var quietPress: QuietPress { QuietPress() }
}
