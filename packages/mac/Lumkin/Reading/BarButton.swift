import SwiftUI

struct BarButton: ButtonStyle {
  @State private var isPointedAt = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(isPointedAt ? .ink : .ink2)
      .frame(width: 28, height: 28)
      .background(
        isPointedAt ? .recessed : .clear, in: .rect(cornerRadius: .cornerSmall)
      )
      .contentShape(.rect)
      .opacity(configuration.isPressed ? 0.6 : 1)
      .animation(.press, value: configuration.isPressed)
      .onHover { isPointedAt = $0 }
  }
}

extension ButtonStyle where Self == BarButton {
  static var barButton: BarButton { BarButton() }
}
