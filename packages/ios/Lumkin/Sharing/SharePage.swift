import SwiftUI

struct SharePage: View {
  let items: [NSExtensionItem]
  let session: Session?
  let finish: () -> Void

  @State private var sharing: Sharing?
  @State private var isOpen = false
  @State private var hasOpened = false

  var body: some View {
    Color.clear
      .sheet(isPresented: $isOpen, onDismiss: close) {
        ShareCard(typed: typed, problem: problem)
      }
      .onChange(of: sharing?.isSent) { _, isSent in if isSent == true { isOpen = false } }
      .task {
        try? await Task.sleep(for: .seconds(1))
        open()
      }
      .task {
        if let session {
          let shared = await Shared(items)
          guard isOpen || !hasOpened else { return }
          sharing = Sharing(shared, on: LumkinServer(session))
        }
        open()
        await sharing?.check()
      }
  }

  private var isConnected: Bool { session != nil && sharing?.problem != .notConnected }

  private var problem: String? {
    guard isConnected else { return String(words: .Words.appConnectOpenFirst) }
    return sharing?.problem == .notSent
      ? String(words: .Words.threadNotSent) : sharing?.attachments.problem
  }

  private func open() {
    guard !hasOpened else { return }
    hasOpened = true
    isOpen = true
  }

  private func close() {
    sharing?.close()
    finish()
  }

  private var typed: Typed? {
    guard isConnected, let sharing else { return nil }
    @Bindable var writing = sharing
    let attachments = sharing.attachments

    return Typed(
      draft: $writing.words, isWorking: sharing.isSending, send: sharing.send,
      attached: attachments.shown,
      attaching: Attaching(
        add: attachments.add, remove: attachments.remove, retry: attachments.retry,
        say: attachments.say),
      link: sharing.link, isShared: true)
  }
}
