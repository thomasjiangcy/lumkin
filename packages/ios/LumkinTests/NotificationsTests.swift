import CryptoKit
import SwiftUI
import Testing
import UserNotifications

@testable import Lumkin

private let key = SymmetricKey(data: Data(0..<32))

private func sealed(_ told: String) throws -> String {
  try #require(AES.GCM.seal(Data(told.utf8), using: key).combined).base64EncodedString()
}

private func said(_ told: String) throws -> Notice.Said {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = try #require(TimeZone(identifier: "Asia/Singapore"))
  calendar.locale = Locale(identifier: "en_GB")
  let clock = Clock(now: Date(timeIntervalSince1970: 1_798_434_000), calendar: calendar)

  return try Notice(sealed: sealed(told), key: key).said(on: clock)
}

private final class Asked {
  var permission = Phone.Permission.notAsked
  var registered = 0
  var unregistered = 0
  var openedSettings = 0

  var phone: Phone {
    Phone(
      permission: { self.permission }, ask: { self.permission = .allowed },
      register: { self.registered += 1 }, unregister: { self.unregistered += 1 },
      openSettings: { self.openedSettings += 1 }, remove: { _ in }, removeAll: {})
  }
}

private struct Offering: View {
  let notifications: Notifications

  var body: some View {
    Dock(
      writing: Writing(
        draft: .constant(""),
        offer: notifications.isOffered
          ? Offer(
            turnOn: { Task { await notifications.turnOn() } }, putOff: notifications.putOff)
          : nil), label: "Write to Lumkin", isOffline: false, ground: .bg)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct NotificationsTests {
  private let asked = Asked()
  private let store: UserDefaults

  init() throws {
    store = try #require(UserDefaults(suiteName: "test-\(UUID().uuidString)"))
  }

  private func notifications(
    relayAddress: RelayAddress = RelayAddress(prove: nil)
  ) -> Notifications {
    Notifications(
      phone: asked.phone, key: SealingKey(keychain: .forTest()), team: "TEAM123456",
      relayAddress: relayAddress, store: store)
  }

  @Test func opensWhatLumkinSealed() throws {
    let content = UNMutableNotificationContent()
    content.userInfo = [
      "sealed":
        """
      DwhPuvvyuP0aZp88PwrW5Llh60vyjvudR1SrdEZ1wt0caJfhXPrgq3XQGFi60djEVgY92I+6szLtllEPKQs+2Khw\
      SzOEJQkJSJzujMJf1eP5yDWgrj2bHAiJD63s1EavROwB+67Xtq9Y7rfkMe69kEHW/0FFQ1zvBclji4BPYyMAxYim\
      Rmv8YX6V74Vb3xYo5zHKALM9EyHEe3OoOvES0MTWWWiOT6hpXN9vYfCNg4K/CE7PgXiJNPOE4j+AH+2ceyHJMBxs\
      rfnxY5B3kWzz8j3k2dLKHf2YspxCcEuBRObjcxHZVdMPuncsbnfD0s0hUZYyJxW4mMcL7KMB0cs=
      """
    ]
    try content.open(with: key)

    #expect(content.title == "Lumkin")
    #expect(content.subtitle == "Three family rooms near the station.")
    #expect(content.threadIdentifier == "3f0f6a1e-0000-4000-8000-000000000003")
    #expect(content.body == "The cheapest is ¥32,000:\n• Hotel Marroad\n• Kariizawa Prince")
    #expect(
      Notice.Place(content)
        == .message(thread: "3f0f6a1e-0000-4000-8000-000000000003", event: "event"))
  }

  @Test func leavesWhatItCannotOpen() throws {
    let content = UNMutableNotificationContent()
    content.body = "Something new from Lumkin"
    content.userInfo = ["sealed": try sealed("{}")]

    #expect(throws: (any Error).self) { try content.open(with: SymmetricKey(size: .bits256)) }
    #expect(content.body == "Something new from Lumkin")
    #expect(Notice.Place(content) == nil)
  }

  @Test func findsWhereAnUnopenedOneLeads() throws {
    let content = UNMutableNotificationContent()
    content.userInfo = [
      "sealed": try sealed(#"{"kind":"answer","thread":"main","event":"event","text":"Seven."}"#)
    ]

    #expect(Notice.Place(content) == nil)
    #expect(Notice.Place(content, key: SymmetricKey(size: .bits256)) == nil)
    #expect(Notice.Place(content, key: key) == .message(thread: "main", event: "event"))
  }

  @Test func asksWhatACardAsks() throws {
    let words = #""text":"Ana isn't free on Friday.""#

    #expect(
      try said(#"{"kind":"card","name":"The Lims",\#(words)}"#)
        == Notice.Said(title: "Share with The Lims?", body: "Ana isn't free on Friday."))
    #expect(
      try said(#"{"kind":"card",\#(words)}"#)
        == Notice.Said(title: "Share with the group?", body: "Ana isn't free on Friday."))
    #expect(
      try said(#"{"kind":"card","name":"The Lims","note":true,\#(words)}"#)
        == Notice.Said(title: "Can The Lims know this?", body: "Ana isn't free on Friday."))
  }

  @Test func saysWhatEachKindIsAbout() throws {
    #expect(
      try said(#"{"kind":"reminder","text":"Bins go out today."}"#)
        == Notice.Said(title: "Reminder", body: "Bins go out today."))
    #expect(
      try said(
        """
        {"kind":"reminder","text":"Bring the X-ray.","about":{"title":"Dentist","place":"Ebisu",
        "from":1798437600000,"to":1798441200000,"allDay":false}}
        """)
        == Notice.Said(title: "Dentist", body: "14:00 to 15:00, at Ebisu\nBring the X-ray."))
    #expect(
      try said(#"{"kind":"message","name":"Heads-up","text":"Rosie's is closed today."}"#)
        == Notice.Said(title: "Heads-up", body: "Rosie's is closed today."))
    #expect(try said(#"{"kind":"failed"}"#) == Notice.Said(body: "Lumkin couldn't reply."))
    #expect(
      try said(#"{"kind":"failed","name":"Morning summary"}"#)
        == Notice.Said(body: "Morning summary didn't finish."))
    #expect(
      try said(
        #"{"kind":"sign-in","signIn":"id","device":{"app":"safari","system":"mac"}}"#)
        == Notice.Said(title: "New sign-in: Safari on Mac", body: "Was it you?"))
  }

  @Test func keepsOneKeyForItselfAndItsNotifier() throws {
    let shared = SealingKey.shared
    let kept = try shared.readOrMake().bytes

    #expect(kept.count == 32)
    #expect(try shared.readOrMake().bytes == kept)
    #expect(try Keychain(service: shared.keychain.service).read() == kept)
  }

  @Test func asksOnceAndLeadsWhoeverRunsLumkinToTheCard() async throws {
    let server = try await RealLumkin.connected()
    let notifications = self.notifications()

    await notifications.check()
    try await notifications.refresh(from: server)
    #expect(notifications.isOffered)
    #expect(notifications.card == nil)

    let window = try shown(Offering(notifications: notifications))
    try await until("It asks") { window.button("Turn on") != nil }
    try window.press("Turn on")
    try await until("It has asked") { asked.registered == 1 }
    try await until("The question goes") { window.button("Turn on") == nil }
    #expect(!notifications.canTurnOn)

    notifications.registered(as: Data(repeating: 171, count: 32))
    try await notifications.refresh(from: server)
    #expect(
      try await server.notifications()
        == NotificationsState(on: true, ready: false, canSetUp: true, relay: true))
    let card = try #require(notifications.card)
    #expect(card.title == "Set up notifications")

    let sheet = try Sheet(card, on: server)
    try await until("The card has loaded") { sheet.page.isReady }
    #expect(
      try await sheet.read("document.body.innerText")?.contains("Open Apple Developer") == true)
    #expect(!sheet.page.isDone)

    asked.permission = .refused
    await notifications.check()
    try await notifications.refresh(from: server)
    #expect(try await !server.notifications().on)
    #expect(notifications.canTurnOn)
    await notifications.turnOn()
    #expect(asked.openedSettings == 1)
  }

  @Test func doesNotAskAgainAfterNotNow() async throws {
    let server = try await RealLumkin.connected()
    let notifications = self.notifications()

    await notifications.check()
    try await notifications.refresh(from: server)
    let window = try shown(Offering(notifications: notifications))
    try await until("It asks") { window.button("Not now") != nil }
    try window.press("Not now")
    try await until("The question goes") { window.button("Not now") == nil }
    #expect(!notifications.isOffered)
    #expect(notifications.canTurnOn)
    #expect(asked.registered == 0)

    let later = self.notifications()
    await later.check()
    try await later.refresh(from: server)
    #expect(!later.isOffered)
    later.registered(as: Data(repeating: 171, count: 32))
    later.startOver()
    #expect(!later.isPutOff)
    #expect(later.token == nil)
    #expect(asked.unregistered == 1)
  }

  @Test func marksTheMainThreadReadOnlyWhileItShows() async throws {
    let server = try await RealLumkin.connected()

    func isRead() async throws -> Bool {
      let read = try await server.read("main", after: nil)
      return read.readUpTo ?? 0 >= read.events.last?.seq ?? 0
    }

    try await following(on: server) { lumkin in
      try await RealLumkin.say("What's on today?")
      try await until("The reply shows") { lumkin.threads.main.said.last == "Nothing is planned." }
      try await until("It's read") { try await isRead() }
      let reply = try #require(lumkin.threads.main.items.last?.event)
      #expect(lumkin.hasSeen(.message(thread: "main", event: reply)))

      lumkin.threads.open(on: reply)
      try await RealLumkin.say("And tomorrow?")
      try await until("The next reply shows") {
        lumkin.threads.main.said.last == "Dentist at eleven."
      }
      try await Task.sleep(for: .seconds(1))
      #expect(try await !isRead())
      lumkin.threads.close()
      try await until("It's read again") { try await isRead() }

      lumkin.threads.open(on: reply)
      lumkin.threads.showsBoth = true
      try await RealLumkin.say("What's on today?")
      try await until("The last reply shows") {
        lumkin.threads.main.said.last == "Nothing is planned."
      }
      try await until("It's read beside a thread") { try await isRead() }
    }
  }

  @Test func leadsFromANotificationToItsMessage() async throws {
    let account = Account(
      saved: SavedSession(service: "test-\(UUID().uuidString)"), drafts: try .some(),
      files: .some())
    try await account.connect(with: RealLumkin.shownCode())
    defer { try? account.forget() }
    let server = LumkinServer(try #require(account.session))
    let notifications = self.notifications()
    account.drafts.save(Draft(text: "What's on today?"), for: "main")

    let window = try shown(
      ReadingView(account: account, server: server, notifications: notifications)
        .environment(\.scenePhase, .active))
    try await until("It can ask") { notifications.isOffered && window.button("Send") != nil }
    #expect(window.button("Turn on") == nil)
    try window.press("Send")
    try await until("It asks once something was sent") { window.button("Turn on") != nil }
    try window.press("Turn on")
    try await until("It has asked") { asked.registered == 1 }
    notifications.registered(as: Data(repeating: 171, count: 32))
    try await until("The key is missing") { window.button("Set up notifications") != nil }

    try await until("It's answered") {
      let events = try await server.read("main", after: nil).events
      return events.last.map { if case .turnFinished = $0.what { true } else { false } } ?? false
    }
    let parent = try #require(
      try await server.read("main", after: nil).events.last {
        if case .responded = $0.what { true } else { false }
      })
    let thread = try await server.startThread(on: parent.id)
    try await RealLumkin.say("And tomorrow?", in: thread)

    try window.press("Set up notifications")
    try await until("The card is open") { window.isShowingCard }
    notifications.tapped = .message(thread: thread, event: "reply")
    try await until("The thread takes its place") { window.says("Reply in thread") }
    #expect(notifications.tapped == nil)

    notifications.tapped = .message(thread: "main", event: parent.id)
    try await until("The main thread is back") { !window.says("Reply in thread") }

    notifications.tapped = .message(thread: UUID().uuidString, event: "reply")
    try await until("One that's gone is forgotten") { notifications.tapped == nil }
    #expect(!window.isShowingCard)
  }
}
