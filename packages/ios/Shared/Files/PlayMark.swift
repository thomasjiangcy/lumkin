import SwiftUI

struct PlayMark: View {
  let size: CGFloat

  var body: some View {
    Icon(image: .play, size: size * 0.4)
      .foregroundStyle(.onTerminal)
      .offset(x: size * 0.03)
      .frame(width: size, height: size)
      .background(.terminal.opacity(0.55), in: .circle)
      .dynamicTypeSize(.large)
  }
}
