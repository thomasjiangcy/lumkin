import SwiftUI

struct ReadingView: View {
  let account: Account
  let server: LumkinServer
  let notifications: Notifications

  @Environment(\.scenePhase) private var scenePhase
  @State private var lumkin: LiveLumkin
  @State private var shelf: FileShelf
  @State private var openNooks = OpenNooks()
  @State private var signingOut = false
  @State private var signOutFailed = false

  init(account: Account, server: LumkinServer, notifications: Notifications) {
    self.notifications = notifications
    self.account = account
    self.server = server
    let source = FileSource.lumkin(server, kept: account.files)
    _lumkin = State(
      initialValue: LiveLumkin(server: server, drafts: account.drafts, source: source))
    _shelf = State(initialValue: FileShelf(source: source))
  }

  private var threads: LiveThreads { lumkin.threads }

  var body: some View {
    ReadingScreen(
      main: shown(threads.main), side: threads.side.flatMap(shown), opened: threads.side?.event,
      connection: lumkin.connection, lumkin: server.address.name, nooks: lumkin.nooks,
      openNooks: openNooks, nookPage: page, signingOut: signingOut, signOutFailed: $signOutFailed,
      actions: actions
    )
    .modifier(OpensNookLinks(address: server.address, open: openNooks.open))
    .environment(shelf)
    .task(id: scenePhase == .background) {
      if scenePhase != .background { await follow() }
    }
    .modifier(
      FollowsNotifications(notifications: notifications, lumkin: lumkin, server: server)
    )
    .onChange(of: lumkin.broken(in: threads.main)) { before, now in
      now.filter { !before.contains($0) }.map(\.title).forEach(announce)
    }
    .onChange(of: openNooks.places.count) { before, now in
      if now > before && !threads.showsBoth { threads.close() }
      threads.isMainCovered = now > 0
      if now > before { threads.holdRecordings() }
    }
    .onAppear {
      shelf.audio.beforePlaying = { Recorder.holdCurrent(whilePlaying: true) }
    }
    .onDisappear { threads.holdRecordings() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { threads.holdRecordings() }
    }
    .onChange(of: threads.goal) { _, goal in
      if goal != nil { openNooks.places = [] }
    }
    .onChange(of: lumkin.connection) { before, now in
      if now == .lost { announce(String(words: .Words.threadUnreachable)) }
      if before == .lost { announce(String(words: .Words.buttonsConnected)) }
    }
  }

  private var actions: ReadingScreen.Actions {
    ReadingScreen.Actions(
      open: { event in threads.open(on: event) }, close: threads.close,
      showsBoth: { threads.showsBoth = $0 },
      turnOnNotifications: notifications.canTurnOn ? offer.turnOn : nil,
      signOut: signOut, forget: { try? account.forget() })
  }

  private var offer: Offer {
    Offer(
      turnOn: { Task { await notifications.turnOn() } }, putOff: notifications.putOff)
  }

  private func isOffered(in thread: LiveThread) -> Bool {
    notifications.isOffered && thread.sent > 0
      && (thread === threads.main || threads.main.sent == 0)
  }

  private func shown(_ thread: LiveThread) -> Conversation? {
    let card = thread === threads.main ? notifications.card : nil

    return ShownThreads(account: account, server: server, lumkin: lumkin, shelf: shelf)
      .shown(thread, and: card.map { [$0] } ?? [], offer: isOffered(in: thread) ? offer : nil)
  }

  private func page(of nook: String, inside path: String) -> NookPage {
    NookPage(
      nook, at: server.page(of: nook, inside: path), on: server, kept: account.pages)
  }

  private func follow() async {
    do {
      try await lumkin.follow()
    } catch LumkinServer.Failure.signedOut {
      try? account.forgetEnded()
    } catch {}
  }

  private func signOut() {
    signingOut = true

    Task {
      defer { signingOut = false }

      do {
        try await account.signOut()
      } catch {
        signOutFailed = true
      }
    }
  }
}
