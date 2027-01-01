import SwiftUI

struct MicrophoneButton: View {
  let size: CGFloat
  let writing: Writing

  var body: some View {
    Button(action: writing.record) {
      Icon(image: .mic, size: 20)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space4))
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(.Words.filesRecord)
    .opacity(writing.isRecording ? 0 : 1)
    .accessibilityHidden(writing.isRecording)
    .disabled(writing.isRecording)
    .transition(.opacity)
  }
}
