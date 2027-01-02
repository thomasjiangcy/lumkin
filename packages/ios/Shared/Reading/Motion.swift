import SwiftUI

nonisolated extension Animation {
  static let press = timingCurve(.ease, duration: .press)
  static let leave = timingCurve(.ease, duration: .leave)
  static let change = timingCurve(.ease, duration: .change)
  static let arrive = timingCurve(.ease, duration: .arrive)
  static let keyboard = interpolatingSpring(mass: 3, stiffness: 1000, damping: 500)
}

extension TimelineSchedule where Self == AnimationTimelineSchedule {
  static func upTo(_ frames: Double, paused: Bool) -> AnimationTimelineSchedule {
    .animation(minimumInterval: 1 / frames, paused: paused)
  }
}

extension AnyTransition {
  static func rise(still: Bool) -> AnyTransition {
    .asymmetric(
      insertion: still ? .opacity.animation(.arrive) : .opacity.combined(with: .offset(y: 10)),
      removal: .identity)
  }
}

struct Swaps: ViewModifier {
  let isShown: Bool

  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    content
      .opacity(isShown ? 1 : 0)
      .scaleEffect(isShown || still ? 1 : 0.6)
      .animation(.change, value: isShown)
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
