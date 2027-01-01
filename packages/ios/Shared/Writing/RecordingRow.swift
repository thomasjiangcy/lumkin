import SwiftUI

struct RecordingRow<Send: View, Hint: View>: View {
  let recorder: Recorder
  let isDown: Bool
  let size: CGFloat
  let cancel: () -> Void
  let play: () -> Void
  let stop: () -> Void
  @ViewBuilder let send: Send
  @ViewBuilder let hint: Hint

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Group {
      if isDown { hint } else { row.transition(.opacity) }
    }
    .animation(.change, value: recorder.state)
    .onChange(of: recorder.state) { before, now in
      if before == .recording && now == .held {
        announce(String(words: .Words.filesRecordingStopped))
      }
      if now == .transcribing { announce(String(words: .Words.filesTranscribing)) }
    }
  }

  private var row: some View {
    HStack(spacing: .space8) {
      button(.X, size: 18, .Words.buttonsCancel, cancel)
      if recorder.state == .held {
        button(
          recorder.isPlaying ? .pause : .play, size: 16,
          recorder.isPlaying ? .Words.filesPause : .Words.filesPlay, play
        )
        .transition(.opacity)
      }
      if let status {
        Text(status)
          .font(.lumkinSmall)
          .foregroundStyle(.ink)
          .frame(maxWidth: .infinity, alignment: .leading)
          .transition(.opacity)
      } else {
        SoundBars(recorder: recorder)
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
          .padding(.trailing, canStop ? 0 : .space4)
          .transition(.opacity)
      }
      if canStop {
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
  }

  private var canStop: Bool { recorder.state == .recording }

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

extension RecordingRow where Hint == EmptyView {
  init(
    recorder: Recorder, size: CGFloat, cancel: @escaping () -> Void, play: @escaping () -> Void,
    stop: @escaping () -> Void, @ViewBuilder send: () -> Send
  ) {
    self.init(
      recorder: recorder, isDown: false, size: size, cancel: cancel, play: play, stop: stop,
      send: send
    ) { EmptyView() }
  }
}
