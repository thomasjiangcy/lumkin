import SwiftUI

struct MicrophoneButton: View {
  let size: CGFloat
  let record: () -> Void

  var body: some View {
    Button(action: record) {
      Icon(image: .mic, size: 20)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space4))
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(.Words.filesRecord)
    .accessibilityAddTraits(.startsMediaSession)
    .transition(.opacity)
  }
}
