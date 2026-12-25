import SwiftUI
import WebKit

struct ReadingView: View {
  let account: Account
  let session: Session

  @Environment(\.scenePhase) private var scenePhase
  @State private var threads: LiveThreads
  @State private var shelf: FileShelf
  @State private var kept = WKWebsiteDataStore.nonPersistent()
  @State private var signingOut = false
  @State private var signOutFailed = false

  init(account: Account, session: Session) {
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
      connection: threads.connection, lumkin: session.address.name, signingOut: signingOut,
      signOutFailed: $signOutFailed, actions: actions
    )
    .environment(shelf)
    .task(id: scenePhase == .background) {
      if scenePhase != .background { await follow() }
    }
    .onChange(of: threads.broken(in: threads.main)) { before, now in
      now.filter { !before.contains($0) }.map(\.title).forEach(announce)
    }
    .onChange(of: threads.connection) { before, now in
      if now == .lost { announce(String(localized: .Words.threadUnreachable)) }
      if before == .lost { announce(String(localized: .Words.buttonsConnected)) }
    }
  }

  private var actions: ReadingScreen.Actions {
    ReadingScreen.Actions(
      open: { event in threads.open(on: event) }, close: threads.close,
      signOut: signOut, forget: { try? account.forget() })
  }

  private func shown(_ thread: LiveThread) -> Conversation? {
    guard thread.isLoaded, let hasModel = threads.hasModel else { return nil }

    @Bindable var thread = thread
    let isClosed = !hasModel

    return Conversation(
      items: isClosed ? thread.items.filter { !$0.isWorking } : thread.items,
      earlierShown: thread.earlierShown, earlier: thread.earlier,
      loadEarlier: { Task { await thread.loadEarlier() } }, showEarlier: thread.showEarlier,
      sent: thread.sent,
      writing: Writing(
        draft: $thread.draft, problem: thread.problem, isClosed: isClosed,
        isWorking: thread.isWorking, startsTyping: thread.startsHere, send: thread.send,
        stop: { Task { await thread.stop() } }, attached: thread.attachments.shown,
        attaching: Attaching(
          add: thread.attachments.add, remove: thread.attachments.remove,
          retry: thread.attachments.retry, say: thread.attachments.say),
        broken: threads.broken(in: thread), cards: isClosed ? [] : thread.cards, page: page,
        newSignIns: thread === threads.main ? threads.newSignIns : [], answer: answer))
  }

  private func page(of card: OpenCard) -> CardPage {
    CardPage(
      card, at: LumkinServer(address: session.address).page(of: card), as: session, kept: kept)
  }

  private func answer(_ signIn: NewSignIn, _ given: NewSignIn.Answer) async throws {
    try await LumkinServer(address: session.address).answer(signIn, given, as: session)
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
