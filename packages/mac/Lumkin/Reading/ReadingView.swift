import SwiftUI

struct ReadingView: View {
  @Bindable var connected: OpenLumkin

  @Environment(\.appearsActive) private var isInFront

  private var lumkin: LiveLumkin { connected.lumkin }
  private var threads: LiveThreads { lumkin.threads }

  var body: some View {
    ReadingWindow(
      main: connected.shown(threads.main), side: threads.side.flatMap(connected.shown),
      opened: threads.side?.event,
      connection: lumkin.connection, lumkin: connected.server.address.name,
      open: threads.open(on:), close: threads.close
    )
    .environment(connected.shelf)
    .alert(.Words.accountNotSignedOut, isPresented: $connected.signOutFailed) {
      Button(.Words.accountSignOutHere, role: .destructive, action: connected.forget)
      Button(.Words.buttonsCancel, role: .cancel) {}
    }
    .onChange(of: isInFront, initial: true) { threads.isSeen = isInFront }
    .onAppear { threads.hasWindow = true }
    .onDisappear {
      threads.isSeen = false
      threads.hasWindow = false
      threads.holdRecordings()
    }
    .onChange(of: lumkin.connection) { before, now in
      if now == .lost { announce(String(words: .Words.threadUnreachable)) }
      if before == .lost { announce(String(words: .Words.buttonsConnected)) }
    }
  }
}
