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
        isTyping: $isTyping, isRecording: false, canRecord: false
      ) { size in
        AddButton(
          size: size, room: max(Attachments.most - writing.attached.count, 1),
          attaching: writing.attaching
        ) {
        }
      } microphone: { _ in
        EmptyView()
      } recording: { _, _ in
        EmptyView()
      }
    }
    .modifier(
      DockGround(
        writing: writing, isOffline: isOffline, color: ground,
        hasNote: isOffline || writing.updatedTo != nil || writing.problem != nil)
    )
    .onChange(of: isBesideAThread) { if !isBesideAThread { isTyping = true } }
    .onChange(of: writing.edited) { _, edited in if edited != nil { isTyping = true } }
  }
}
