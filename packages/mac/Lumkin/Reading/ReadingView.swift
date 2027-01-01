import SwiftUI

struct ReadingView: View {
  @Bindable var connected: OpenLumkin

  @Environment(\.appearsActive) private var isInFront

  private var lumkin: LiveLumkin { connected.lumkin }
  private var threads: LiveThreads { lumkin.threads }

  var body: some View {
    ReadingWindow(
      main: shown(threads.main), side: threads.side.flatMap(shown), opened: threads.side?.event,
      connection: lumkin.connection, lumkin: connected.server.address.name,
      open: threads.open(on:), close: threads.close
    )
    .environment(connected.shelf)
    .alert(.Words.accountNotSignedOut, isPresented: $connected.signOutFailed) {
      Button(.Words.accountSignOutHere, role: .destructive, action: connected.forget)
      Button(.Words.buttonsCancel, role: .cancel) {}
    }
    .onChange(of: isInFront, initial: true) { threads.isSeen = isInFront }
    .onDisappear { threads.isSeen = false }
    .onChange(of: lumkin.connection) { before, now in
      if now == .lost { announce(String(words: .Words.threadUnreachable)) }
      if before == .lost { announce(String(words: .Words.buttonsConnected)) }
    }
  }

  private func shown(_ thread: LiveThread) -> Conversation? {
    guard thread.isLoaded, let hasModel = lumkin.hasModel else { return nil }

    return Conversation(
      items: hasModel ? thread.items : thread.items.filter { !$0.isWorking },
      earlierChanges: thread.earlierChanges, earlier: thread.earlier,
      loadEarlier: { Task { await thread.loadEarlier() } }, showEarlier: thread.showEarlier,
      letGoOfEarlier: thread.letGoOfEarlier, sent: thread.sent, goal: threads.goal,
      letters: Letters(showsFrom: lumkin.hasSeveralEmails, press: thread.press))
  }
}
