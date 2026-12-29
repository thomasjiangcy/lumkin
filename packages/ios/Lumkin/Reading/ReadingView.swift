import SwiftUI

struct ReadingView: View {
  let account: Account
  let session: Session
  let notifications: Notifications

  @Environment(\.scenePhase) private var scenePhase
  @State private var threads: LiveThreads
  @State private var shelf: FileShelf
  @State private var openNooks = OpenNooks()
  @State private var signingOut = false
  @State private var signOutFailed = false

  init(account: Account, session: Session, notifications: Notifications) {
    self.notifications = notifications
    self.account = account
    self.session = session
    let source = FileSource.lumkin(session, kept: account.files)
    _threads = State(
      initialValue: LiveThreads(session: session, drafts: account.drafts, source: source))
    _shelf = State(initialValue: FileShelf(source: source))
  }

  var body: some View {
    ReadingScreen(
      main: shown(threads.main), side: threads.side.flatMap(shown), opened: threads.side?.event,
      connection: threads.connection, lumkin: session.address.name, nooks: threads.nooks,
      openNooks: openNooks, nookPage: page, signingOut: signingOut, signOutFailed: $signOutFailed,
      actions: actions
    )
    .environment(\.openURL, OpenURLAction(handler: follow))
    .environment(shelf)
    .task(id: scenePhase == .background) {
      if scenePhase != .background { await follow() }
    }
    .modifier(
      FollowsNotifications(notifications: notifications, threads: threads, session: session)
    )
    .onChange(of: threads.broken(in: threads.main)) { before, now in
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
    .onChange(of: threads.connection) { before, now in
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

  private func broken(in thread: LiveThread) -> [OpenCard] {
    let broken = threads.broken(in: thread)

    return if thread === threads.main, let card = notifications.card { broken + [card] } else {
      broken
    }
  }

  private func shown(_ thread: LiveThread) -> Conversation? {
    guard thread.isLoaded, let hasModel = threads.hasModel else { return nil }

    @Bindable var thread = thread
    let isClosed = !hasModel
    let isMain = thread === threads.main

    return Conversation(
      items: isClosed ? thread.items.filter { !$0.isWorking } : thread.items,
      earlierShown: thread.earlierShown, earlier: thread.earlier,
      loadEarlier: { Task { await thread.loadEarlier() } }, showEarlier: thread.showEarlier,
      sent: thread.sent, goal: threads.goal,
      writing: Writing(
        draft: $thread.draft, problem: thread.problem, isClosed: isClosed,
        isWorking: thread.isWorking, isChecking: thread.isChecking, startsTyping: thread.startsHere,
        send: thread.send,
        stop: { Task { await thread.stop() } }, recorder: thread.recorder, talking: thread.talking,
        record: {
          shelf.audio.pause()
          Task { await threads.record(in: thread) }
        },
        cancelRecording: thread.cancelRecording,
        playRecording: {
          shelf.audio.pause()
          Task { await thread.recorder.togglePlaying() }
        },
        stopRecording: { Task { await thread.stopRecording() } },
        sendRecording: { Task { await thread.sendRecording() } },
        attached: thread.attachments.shown,
        attaching: Attaching(
          add: thread.attachments.add, remove: thread.attachments.remove,
          retry: thread.attachments.retry, say: thread.attachments.say),
        broken: broken(in: thread),
        cards: isClosed ? [] : thread.cards, page: page,
        newSignIns: isMain ? threads.newSignIns : [],
        release: isMain ? threads.release : nil, updatedTo: isMain ? threads.updatedTo : nil,
        goal: threads.goal,
        offer: isOffered(in: thread) ? offer : nil, answer: answer,
        answerRelease: answer),
      letters: Letters(showsFrom: threads.hasSeveralEmails, press: thread.press))
  }

  private func page(of card: OpenCard) -> CardPage {
    CardPage(
      card, at: LumkinServer(address: session.address).page(of: card), as: session,
      kept: account.pages)
  }

  private func page(of nook: String, inside path: String) -> NookPage {
    NookPage(
      nook, at: LumkinServer(address: session.address).page(of: nook, inside: path), as: session,
      kept: account.pages)
  }

  private func follow(_ link: URL) -> OpenURLAction.Result {
    guard let place = NookPlace(link, on: session.address) else { return .systemAction }

    openNooks.open(place)
    return .handled
  }

  private func answer(_ signIn: NewSignIn, _ given: NewSignIn.Answer) async throws {
    try await LumkinServer(address: session.address).answer(signIn, given, as: session)
  }

  private func answer(_ release: ReleaseNotice, _ given: ReleaseNotice.Answer) async throws {
    try await LumkinServer(address: session.address).answer(release, given, as: session)
  }

  private func follow() async {
    do {
      try await threads.follow()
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
