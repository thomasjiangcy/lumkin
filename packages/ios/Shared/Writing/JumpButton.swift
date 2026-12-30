import SwiftUI

struct JumpButton: View {
  let isShown: Bool
  let jump: () -> Void

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Button(action: jump) { Icon(image: .arrowDown, size: 18) }
      .buttonStyle(RoundButton())
      .accessibilityLabel(.Words.threadJump)
      .opacity(isShown ? 1 : 0)
      .scaleEffect(isShown || still ? 1 : 0.9)
      .offset(y: isShown || still ? 0 : 8)
      .animation(isShown ? .arrive : .change, value: isShown)
      .allowsHitTesting(isShown)
      .accessibilityHidden(!isShown)
  }
}

private struct RoundButton: ButtonStyle {
  @ScaledMetric(relativeTo: .body) private var size = 36

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(.ink2)
      .frame(width: size, height: size)
      .background {
        Circle()
          .fill(
            .surface
              .shadow(.inner(color: .edgeLight, radius: 0, y: 1))
              .shadow(.drop(color: .edgeDark, radius: 0, y: 1))
              .shadow(.drop(color: .lift, radius: 2.5, y: 2))
          )
          .strokeBorder(.hairline)
      }
      .contentShape(.circle.inset(by: -.space4))
      .offset(y: configuration.isPressed ? 1 : 0)
      .animation(.press, value: configuration.isPressed)
  }
}
