import Foundation
import Observation

@Observable final class Notices {
  private(set) var permission: NoticeCenter.Permission?
  private(set) var isPutOff: Bool
  var tapped: Notice.Place?

  @ObservationIgnored private let center: NoticeCenter
  @ObservationIgnored private let store: UserDefaults
  @ObservationIgnored private let settles: Duration

  private static let putOff = "notifications-put-off"
  private static let told = "notifications-told"

  init(
    center: NoticeCenter = .this, store: UserDefaults = .standard,
    settles: Duration = .milliseconds(5500)
  ) {
    self.center = center
    self.store = store
    self.settles = settles
    isPutOff = store.bool(forKey: Self.putOff)
  }

  var isOffered: Bool { permission == .notAsked && !isPutOff }

  func check() async { permission = await center.permission() }

  func turnOn() async {
    if permission == .refused { return center.openSettings() }

    await center.ask()
    await check()
  }

  func putOff() {
    isPutOff = true
    store.set(true, forKey: Self.putOff)
  }

  func forgetSeen(in lumkin: LiveLumkin) async {
    for await changes in Observations({ lumkin.changes }) where changes > 0 {
      await center.remove(lumkin.hasSeen)
    }
  }

  func tell(from server: LumkinServer, in lumkin: LiveLumkin) async {
    for await changes in Observations({ lumkin.changes }) where changes > 0 {
      do {
        try await Task.sleep(for: settles)
        let unread = try await server.unread()
        await show(lumkin.newSignIns.map(\.notice) + unread.compactMap(\.shown), in: lumkin)
      } catch {
        if Task.isCancelled { return }
      }
    }
  }

  func open(in lumkin: LiveLumkin) async {
    for await (place, _) in Observations({ (self.tapped, lumkin.changes) }) {
      guard let place, lumkin.threads.main.isLoaded else { continue }

      do {
        try await lumkin.threads.open(place)
        tapped = nil
      } catch LumkinServer.Failure.unexpected(status: 404) {
        tapped = nil
      } catch {}
    }
  }

  func reply(_ words: String, to place: Notice.Place, in lumkin: LiveLumkin) async {
    guard case .message(let thread, let event) = place, !words.isBlank else { return }

    do {
      try await lumkin.threads.reply(words, in: thread)
    } catch {
      await center.show(
        NoticeCenter.Shown(
          id: "\(event)-reply",
          said: Notice.Said(body: String(words: .Words.threadNotSent)), place: place))
    }
  }

  func startOver() {
    tapped = nil
    isPutOff = false
    for key in [Self.putOff, Self.told] { store.removeObject(forKey: key) }
    center.removeAll()
  }

  private func show(_ notices: [NoticeCenter.Shown], in lumkin: LiveLumkin) async {
    let told = store.stringArray(forKey: Self.told)
    let new = notices.filter { told?.contains($0.id) == false }

    store.set(notices.map(\.id), forKey: Self.told)
    await check()
    guard permission == .allowed, !lumkin.threads.isSeen else { return }

    for notice in new { await center.show(notice) }
  }
}

nonisolated extension Notice {
  fileprivate var shown: NoticeCenter.Shown? {
    guard let place, let event else { return nil }

    return NoticeCenter.Shown(id: event, said: said(), place: place, canReply: kind != "card")
  }
}

nonisolated extension NewSignIn {
  fileprivate var notice: NoticeCenter.Shown {
    NoticeCenter.Shown(
      id: id,
      said: Notice.Said(
        title: String(words: .Words.newSignInTitle(device: device.name)),
        body: String(words: .Words.newSignInWasItYou)), place: .signIn(id))
  }
}
