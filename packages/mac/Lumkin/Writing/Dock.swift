import SwiftUI

struct Dock: View {
  let writing: Writing
  let label: String
  let isOffline: Bool
  let ground: Color
  var isBesideAThread = false

  @State private var isTyping = true

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      DockNotes(writing: writing, isOffline: isOffline)
      MessageBox(
        typed: writing.typed,
        label: writing.isClosed ? String(words: .Words.threadConnectToStart) : label,
        isTyping: $isTyping, isRecording: writing.isRecording, canRecord: writing.canRecord
      ) { size in
        if writing.isChecking {
          DiscardButton(size: size) { writing.draft.wrappedValue = "" }
        } else {
          AddButton(
            size: size, room: max(Attachments.most - writing.attached.count, 1),
            attaching: writing.attaching)
        }
      } microphone: { size in
        MicrophoneButton(size: size, writing: writing)
      } recording: { size, _ in
        if let recorder = writing.recorder {
          RecordingRow(
            recorder: recorder, size: size, cancel: writing.cancelRecording,
            play: writing.playRecording, stop: writing.stopRecording
          ) {
            SendButton(stops: false, size: size, send: writing.sendRecording, stop: {})
              .disabled(!writing.canSendRecording)
          }
        }
      }
    }
    .animation(.change, value: writing.isChecking)
    .onChange(of: writing.isChecking) {
      if writing.isChecking { announce(writing.draft.wrappedValue) }
    }
    .onChange(of: writing.isClosed) { if writing.isClosed { Recorder.holdCurrent() } }
    .onChange(of: writing.isRecording) { isTyping = !writing.isRecording }
    .modifier(
      DockGround(
        writing: writing, isOffline: isOffline, color: ground,
        hasNote: isOffline || writing.updatedTo != nil || writing.problem != nil)
    )
    .onChange(of: isBesideAThread) { if !isBesideAThread { isTyping = true } }
    .onChange(of: writing.edited) { _, edited in if edited != nil { isTyping = true } }
  }
}
