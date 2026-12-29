import SwiftUI

struct RecordingRow<Send: View>: View {
  let recorder: Recorder
  let size: CGFloat
  let cancel: () -> Void
  let play: () -> Void
  let stop: () -> Void
  @ViewBuilder let send: Send

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    HStack(spacing: .space8) {
      button(.X, size: 18, .Words.buttonsCancel, cancel)
      if recorder.state == .held || recorder.state == .sending {
        button(
          recorder.isPlaying ? .pause : .play, size: 16,
          recorder.isPlaying ? .Words.filesPause : .Words.filesPlay, play
        )
        .disabled(recorder.state == .sending)
        .transition(.opacity)
      }
      if let status {
        Text(status)
          .font(.lumkinSmall)
          .foregroundStyle(.ink)
          .frame(maxWidth: .infinity, alignment: .leading)
          .transition(.opacity)
      } else {
        Levels(levels: recorder.levels)
          .frame(height: 24)
          .accessibilityElement()
          .accessibilityLabel(
            recorder.state == .recording ? .Words.filesRecording : .Words.filesAudio)
      }
      if recorder.state != .transcribing {
        Text(SentFile.length(Int(recorder.playedTo ?? recorder.length)))
          .font(.lumkinSmall)
          .monospacedDigit()
          .foregroundStyle(.ink2)
          .fixedSize()
          .padding(.trailing, recorder.state == .recording ? 0 : .space4)
          .transition(.opacity)
      }
      if recorder.state == .recording {
        Button(action: stop) {
          RoundedRectangle(cornerRadius: .cornerSmall)
            .fill(.danger)
            .frame(width: 16, height: 16)
            .frame(width: size, height: size)
            .contentShape(.rect.inset(by: -.space4))
        }
        .buttonStyle(.quietPress)
        .disabled(!recorder.canSend)
        .opacity(recorder.canSend ? 1 : 0.4)
        .accessibilityLabel(.Words.buttonsStop)
        .transition(.opacity)
      }
      send
    }
    .animation(.change, value: recorder.state)
    .onChange(of: recorder.state) { before, now in
      if before == .recording && now == .held {
        announce(String(words: .Words.filesRecordingStopped))
      }
      if now == .transcribing { announce(String(words: .Words.filesTranscribing)) }
    }
  }

  private var status: LocalizedStringResource? {
    switch recorder.state {
    case .recording where still: .Words.filesRecording
    case .transcribing: .Words.filesTranscribing
    default: nil
    }
  }

  private func button(
    _ image: ImageResource, size icon: CGFloat, _ name: LocalizedStringResource,
    _ press: @escaping () -> Void
  ) -> some View {
    Button(action: press) {
      Icon(image: image, size: icon)
        .foregroundStyle(.ink2)
        .frame(width: size, height: size)
        .contentShape(.rect.inset(by: -.space4))
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(name)
  }
}

struct Levels: View {
  static let step: CGFloat = 6

  let levels: [Double]
  var color = Color.warm

  private let width: CGFloat = 3

  var body: some View {
    Canvas { canvas, size in
      let room = Int((size.width / Self.step).rounded())
      let shown = Array(levels.suffix(room))
      let unused = room - shown.count

      for place in 0..<room {
        let level = place < unused ? 0 : shown[place - unused]
        let height = width + (size.height - width) * level
        let bar = CGRect(
          x: size.width - CGFloat(room - place) * Self.step + Self.step - width,
          y: (size.height - height) / 2, width: width, height: height)

        canvas.fill(
          Path(roundedRect: bar, cornerRadius: width / 2),
          with: .color(place < unused ? .line : color))
      }
    }
  }
}
