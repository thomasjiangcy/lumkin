import SwiftUI

struct ReadingView: View {
  let connected: OpenLumkin
  let presence: Presence
  var updates = Updates()

  @Environment(\.appearsActive) private var isInFront
  @Environment(\.openWindow) private var openWindow
  @State private var showsNooks = false

  private var lumkin: LiveLumkin { connected.lumkin }
  private var threads: LiveThreads { lumkin.threads }

  var body: some View {
    ReadingWindow(
      main: connected.shown(threads.main), side: threads.side.flatMap(connected.shown),
      opened: threads.side?.event,
      connection: lumkin.connection, lumkin: connected.server.address.name, nooks: lumkin.nooks,
      usesSide: threads.isUsingSide,
      showsNooks: $showsNooks,
      update: update,
      openNook: open,
      open: threads.open(on:), close: threads.close
    )
    .modifier(OpensNookLinks(address: connected.server.address, open: open))
    .environment(connected.shelf)
    .onChange(of: isInFront && !presence.isAway, initial: true) { _, isSeen in
      threads.isSeen = isSeen
    }
    .onReceive(NotificationCenter.default.publisher(for: NSWindow.willBeginSheetNotification)) {
      _ in connected.hasSheet = true
    }
    .onReceive(NotificationCenter.default.publisher(for: NSWindow.didEndSheetNotification)) {
      _ in connected.hasSheet = false
    }
    .onAppear { threads.hasWindow = true }
    .onDisappear {
      threads.isSeen = false
      threads.hasWindow = false
      threads.holdRecordings()
      threads.closeCards()
    }
    .onChange(of: lumkin.connection) { before, now in
      if now == .lost { announce(String(words: .Words.threadUnreachable)) }
      if before == .lost { announce(String(words: .Words.buttonsConnected)) }
    }
  }

  private var update: (() -> Void)? {
    guard updates.isOverdue, !threads.isBusy else { return nil }
    return { updates.update() }
  }

  private func open(_ place: NookPlace) {
    switch place {
    case .list: showsNooks = true
    case .nook(let id, _, let inside):
      connected.open(nook: id, inside: inside)
      openWindow(id: NookWindow.id, value: id)
    }
  }
}
