import Foundation
import Observation

@Observable final class OpenLumkin {
  let server: LumkinServer
  let lumkin: LiveLumkin
  let shelf: FileShelf
  let fit = Fit()
  var signOutFailed = false
  var hasSheet = false
  private(set) var isSigningOut = false
  private(set) var nookPages: [String: NookPage] = [:]
  private(set) var livePages: [URL: LivePage] = [:]

  @ObservationIgnored private let account: Account
  @ObservationIgnored private let awake = StaysAwake(
    options: .userInitiatedAllowingIdleSystemSleep, reason: "Listening to Lumkin")
  @ObservationIgnored private var following: Task<Void, Never>?
  @ObservationIgnored private var telling: [Task<Void, Never>] = []

  let notices: Notices

  init(to session: Session, for account: Account, telling notices: Notices) {
    self.account = account
    self.notices = notices
    server = LumkinServer(session)
    let source = FileSource.lumkin(server, kept: account.files)
    lumkin = LiveLumkin(server: server, drafts: account.drafts, source: source)
    shelf = FileShelf(source: source)
    lumkin.threads.showsBoth = true
    lumkin.threads.isSeen = false
    lumkin.threads.hasWindow = false
    telling = [
      Task { [lumkin] in await notices.forgetSeen(in: lumkin) },
      Task { [lumkin, server] in await notices.tell(from: server, in: lumkin) },
      Task { [lumkin] in await notices.open(in: lumkin) },
      Task { [fit, lumkin, server] in await fit.follow(lumkin, on: server) },
    ]
    shelf.audio.beforePlaying = { Recorder.holdCurrent(whilePlaying: true) }
  }

  func follow() {
    following?.cancel()
    following = Task { [lumkin, account] in
      do {
        try await lumkin.follow()
      } catch LumkinServer.Failure.signedOut {
        try? account.forgetEnded()
      } catch {}
    }
  }

  func open(nook id: String, inside path: String = "") {
    if let page = nookPages[id], path.isEmpty || page.isShowing(path) { return }

    nookPages[id] = NookPage(
      id, at: server.page(of: id, inside: path), on: server, kept: account.pages)
  }

  func close(_ page: NookPage) {
    if nookPages[page.id] === page { nookPages[page.id] = nil }
  }

  func open(live address: URL) {
    if livePages[address] == nil {
      livePages[address] = LivePage(at: address, kept: account.pages)
    }
  }

  func close(_ page: LivePage) { livePages[page.address] = nil }

  func reply(_ words: String, to place: Notice.Place) async {
    let replying = Task { [notices, lumkin] in await notices.reply(words, to: place, in: lumkin) }

    telling.append(replying)
    await replying.value
  }

  func update(to release: ReleaseNotice) async throws {
    try await server.answer(release, .update)
    await fit.check(server)
  }

  var isQuiet: Bool {
    !lumkin.threads.isBusy && !lumkin.threads.hasDrafts && !shelf.audio.isPlaying
      && nookPages.isEmpty && livePages.isEmpty && !hasSheet && !lumkin.threads.hasOpenCard
      && !isSigningOut
  }

  func leave() {
    following?.cancel()
    telling.forEach { $0.cancel() }
    awake.end()
    lumkin.threads.holdRecordings()
    shelf.audio.stop()
  }

  func signOut() {
    isSigningOut = true

    Task {
      defer { isSigningOut = false }

      do { try await account.signOut() } catch { signOutFailed = true }
    }
  }

  func shown(_ thread: LiveThread) -> Conversation? {
    var shown = ShownThreads(account: account, server: server, lumkin: lumkin, shelf: shelf)
      .shown(thread, offer: isOffered(in: thread) ? offer : nil)
    shown?.writing?.shown = thread.composer.shownCards
    return shown
  }

  private var offer: Offer {
    Offer(turnOn: { [notices] in Task { await notices.turnOn() } }, putOff: notices.putOff)
  }

  private func isOffered(in thread: LiveThread) -> Bool {
    notices.isOffered && thread.sent > 0
      && (thread === lumkin.threads.main || lumkin.threads.main.sent == 0)
  }

  func forget() { try? account.forget() }
}
