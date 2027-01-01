import Foundation
import SwiftUI
import Testing
import UserNotifications

@testable import Lumkin

private final class Center {
  var permission = NoticeCenter.Permission.allowed
  var shown: [NoticeCenter.Shown] = []
  var openedSettings = 0

  var center: NoticeCenter {
    NoticeCenter(
      permission: { self.permission }, ask: { self.permission = .allowed },
      openSettings: { self.openedSettings += 1 }, show: { self.shown.append($0) },
      remove: { isOver in self.shown.removeAll { isOver($0.place) } },
      removeAll: { self.shown = [] })
  }
}

extension Notices {
  static var quiet: Notices { with(.allowed) }
  static var refused: Notices { with(.refused) }

  private static func with(_ permission: NoticeCenter.Permission) -> Notices {
    let center = Center()

    center.permission = permission
    return Notices(
      center: center.center, store: UserDefaults(suiteName: UUID().uuidString) ?? .standard)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct NoticesTests {
  private let center = Center()
  private let store: UserDefaults

  init() throws {
    store = try #require(UserDefaults(suiteName: "test-\(UUID().uuidString)"))
  }

  private var notices: Notices {
    Notices(center: center.center, store: store, settles: .milliseconds(5500))
  }

  private func open(_ notices: Notices) async throws -> OpenLumkin {
    let session = try await RealLumkin.connected().session
    let account = Account(
      saved: SavedSession(service: "test-\(UUID().uuidString)"), drafts: Drafts(store: store),
      files: .some())
    let open = OpenLumkin(to: session, for: account, telling: notices)

    open.follow()
    try await until("It has loaded") { open.lumkin.threads.main.isLoaded }
    return open
  }

  private func hasTold() async throws {
    try await until("It knows what there is") {
      store.stringArray(forKey: "notifications-told") != nil
    }
  }

  @Test func tellsOnceAboutAnAnswerAndTakesItBackOnceItIsRead() async throws {
    let open = try await open(notices)
    defer { open.leave() }
    try await hasTold()
    #expect(center.shown.isEmpty)

    try await RealLumkin.say("What's on today?")
    try await until("It tells") { !center.shown.isEmpty }
    let told = try #require(center.shown.first)
    #expect(center.shown.count == 1)
    #expect(told.said == Notice.Said(body: "Nothing is planned."))
    #expect(told.canReply)

    open.lumkin.threads.hasWindow = true
    open.lumkin.threads.isSeen = true
    try await until("It's taken back") { center.shown.isEmpty }
  }

  @Test func opensWhatWasClicked() async throws {
    let notices = notices
    notices.tapped = .signIn("phone")
    let open = try await open(notices)
    defer { open.leave() }

    try await until("It leads there") { open.lumkin.threads.goal?.id == "phone" }
    #expect(notices.tapped == nil)
  }

  @Test func staysQuietWhileYouAreLookingAtLumkin() async throws {
    let open = try await open(notices)
    defer { open.leave() }
    try await hasTold()
    open.lumkin.threads.hasWindow = true
    open.lumkin.threads.isSeen = true

    try await RealLumkin.say("What's on today?")
    let before = open.lumkin.changes
    try await until("It hears about it") { open.lumkin.changes > before }
    try await Task.sleep(for: .seconds(8))
    #expect(center.shown.isEmpty)
  }

  @Test func sendsAReplyWithoutOpeningLumkin() async throws {
    let notices = notices
    let open = try await open(notices)
    defer { open.leave() }

    await notices.reply(
      "And tomorrow?", to: .message(thread: "main", event: "one"), in: open.lumkin)
    try await until("Lumkin answers") {
      open.lumkin.threads.main.items.contains { "\($0)".contains("Dentist at eleven.") }
    }
    #expect(open.lumkin.threads.main.composer.draft.isEmpty)
  }

  @Test func keepsAReplyThatDidNotSend() async {
    let lumkin = LiveLumkin(server: .nowhere, drafts: Drafts(store: store))
    lumkin.threads.main.composer.draft = "Half written"

    await notices.reply("Yes please.", to: .message(thread: "main", event: "one"), in: lumkin)
    #expect(lumkin.threads.main.composer.draft == "Yes please.\n\nHalf written")
    #expect(
      center.shown.map(\.said.body)
        == ["That didn't send. Check your connection, and try again."])
  }

  @Test func keepsAReplyUntilItKnowsWhichThreadItBelongsTo() async throws {
    let drafts = Drafts(store: store)
    let nowhere = LiveLumkin(server: .nowhere, drafts: drafts)

    await notices.reply("Yes please.", to: .message(thread: "family", event: "one"), in: nowhere)
    let kept = try #require(Drafts(store: store).replies.first)
    #expect(kept.thread == "family" && kept.message.text == "Yes please.")

    drafts.replies = [KeptReply(thread: "main", message: kept.message)]
    let open = try await open(notices)
    defer { open.leave() }
    let composer = open.lumkin.threads.main.composer
    try await until("The words are back") { composer.draft == "Yes please." }
    #expect(composer.tried.map(\.key) == [kept.message.key])
    #expect(Drafts(store: store).replies.isEmpty)
  }

  @Test func offersUntilYouAnswer() async {
    center.permission = .notAsked
    let notices = notices
    await notices.check()
    #expect(notices.isOffered)

    notices.putOff()
    #expect(!notices.isOffered)
    let later = self.notices
    await later.check()
    #expect(!later.isOffered)

    notices.startOver()
    #expect(notices.isOffered)
    await notices.turnOn()
    #expect(!notices.isOffered && notices.permission == .allowed)
  }

  @Test func staysQuietOnceTurnedOff() async throws {
    let notices = notices
    await notices.check()
    #expect(notices.isOn)
    let open = try await open(notices)
    defer { open.leave() }
    try await hasTold()

    await notices.turn(on: false)
    #expect(!notices.isOn && !notices.isOffered)
    let told = store.stringArray(forKey: "notifications-told") ?? []
    try await RealLumkin.say("What's on today?")
    try await until("It knows about it") {
      store.stringArray(forKey: "notifications-told")?.count ?? 0 > told.count
    }
    try await Task.sleep(for: .milliseconds(200))
    #expect(center.shown.isEmpty)

    notices.startOver()
    #expect(!notices.isOn)
    await notices.turn(on: true)
    #expect(notices.isOn)
  }

  @Test func opensSettingsOnceRefused() async {
    center.permission = .refused
    let notices = notices
    await notices.check()
    await notices.turnOn()

    #expect(center.openedSettings == 1)
  }

  @Test func writesWhereEachOneLeads() {
    let place = Notice.Place.message(thread: "main", event: "one")
    let content = NoticeCenter.content(
      of: .init(id: "one", said: Notice.Said(body: "Seven."), place: place, canReply: true))

    #expect(content.title == "Lumkin" && content.body == "Seven.")
    #expect(content.categoryIdentifier == NoticeCenter.reply)
    #expect(content.threadIdentifier == "main")
    #expect(Notice.Place(content) == place)
  }

  @Test func isAwayUntilEveryReasonIsOver() {
    let presence = Presence()

    presence.leave(for: "locked")
    presence.leave(for: "asleep")
    presence.comeBack(from: "asleep")
    #expect(presence.isAway)
    presence.comeBack(from: "locked")
    #expect(!presence.isAway)
  }
}
