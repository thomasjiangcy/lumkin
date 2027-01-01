import SwiftUI

struct DiscardButton: View {
  let size: CGFloat
  let discard: () -> Void

  var body: some View {
    Button(action: discard) {
      Icon(image: .X, size: 18)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space6))
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(.Words.buttonsDiscard)
  }
}
