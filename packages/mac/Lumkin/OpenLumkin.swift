import Observation

@Observable final class OpenLumkin {
  let server: LumkinServer
  let lumkin: LiveLumkin
  let shelf: FileShelf
  var signOutFailed = false
  private(set) var isSigningOut = false
  private(set) var nookPages: [String: NookPage] = [:]

  @ObservationIgnored private let account: Account
  @ObservationIgnored private var following: Task<Void, Never>?

  init(to session: Session, for account: Account) {
    self.account = account
    server = LumkinServer(session)
    let source = FileSource.lumkin(server, kept: account.files)
    lumkin = LiveLumkin(server: server, drafts: account.drafts, source: source)
    shelf = FileShelf(source: source)
    lumkin.threads.showsBoth = true
    lumkin.threads.isSeen = false
    lumkin.threads.hasWindow = false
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
    let address = server.page(of: id, inside: path)
    if let page = nookPages[id], path.isEmpty || page.address == address { return }

    nookPages[id] = NookPage(id, at: address, on: server, kept: account.pages)
  }

  func close(_ page: NookPage) {
    if nookPages[page.id] === page { nookPages[page.id] = nil }
  }

  func leave() {
    following?.cancel()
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
    ShownThreads(account: account, server: server, lumkin: lumkin, shelf: shelf).shown(thread)
  }

  func forget() { try? account.forget() }
}
