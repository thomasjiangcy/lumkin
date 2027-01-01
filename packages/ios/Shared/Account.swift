import Foundation
import Observation
import WebKit

@Observable
final class Account {
  private(set) var session: Session?

  private(set) var endedByLumkin = false
  private(set) var drafts: Drafts
  private(set) var files: KeptFiles
  let pages: WKWebsiteDataStore
  private let saved: SavedSession

  init(
    saved: SavedSession, drafts: Drafts, files: KeptFiles,
    pages: WKWebsiteDataStore = .nonPersistent()
  ) {
    self.saved = saved
    self.files = files
    self.pages = pages
    self.drafts = drafts
    reopen()
  }

  func reopen() {
    if session == nil { session = try? saved.read() }
  }

  func connect(with link: ConnectLink) async throws {
    try await enter(
      LumkinServer.connect(to: link.address, with: link.code, on: ThisDevice.model))
  }

  func enter(_ lumkin: LumkinServer) async throws {
    do {
      try saved.save(lumkin.session)
    } catch {
      try? await lumkin.end()
      throw error
    }
    startOver()
    await emptyPages()
    session = lumkin.session
    endedByLumkin = false
  }

  func signOut() async throws {
    guard let session else { return }

    try await LumkinServer(session).end()
    try forget()
  }

  func forgetEnded() throws {
    try forget()
    endedByLumkin = true
  }

  func forget() throws {
    try saved.forget()
    startOver()
    Task { await emptyPages() }
    session = nil
  }

  private func startOver() {
    Language.follow(nil)
    KeptAppearance.follow(nil)
    drafts = drafts.startOver()
    files = files.startOver()
  }

  private func emptyPages() async {
    await pages.removeData(
      ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
  }
}
