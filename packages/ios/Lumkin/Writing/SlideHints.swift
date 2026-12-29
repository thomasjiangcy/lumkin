import SwiftUI

struct SlideLeftHint: View {
  let talking: Talking

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Text(.Words.filesSlideLeft)
      .font(.lumkinSmall)
      .foregroundStyle(talking.isNearlyCancelled ? .danger : talking.left > 0 ? .ink : .ink2)
      .lineLimit(1)
      .minimumScaleFactor(0.5)
      .opacity(1 - min(talking.freeing * 2, 1))
      .offset(x: still ? 0 : -.space4 * talking.cancelling)
      .animation(.press, value: talking.isNearlyCancelled)
      .transition(.opacity)
  }
}

struct SlideUpHint: View {
  let talking: Talking
  let ground: Color

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Text(.Words.filesSlideUp)
      .font(.lumkinSmall)
      .foregroundStyle(talking.up > 0 ? .ink : .ink2)
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .padding(.horizontal, .space4)
      .background(ground)
      .opacity(1 - min(talking.cancelling * 2, 1))
      .offset(y: still ? 0 : -.space4 * talking.freeing)
      .allowsHitTesting(false)
      .transition(.opacity)
  }
}
