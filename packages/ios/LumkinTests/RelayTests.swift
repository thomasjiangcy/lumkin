import CryptoKit
import Foundation
import Testing
import UserNotifications

@testable import Lumkin

private final class Iphone {
  let token = SymmetricKey(size: .bits256).bytes
  let key = SealingKey(keychain: .forTest())
  let kept = Keychain.forTest()
  var permission = Phone.Permission.allowed
  var isGenuine = true
  var failures = 0
  private(set) var proved = 0

  var name: String { token.map { String(format: "%02x", $0) }.joined() }

  func notifications() throws -> Notifications {
    let phone = Phone(
      permission: { self.permission }, ask: {}, register: {}, unregister: {}, openSettings: {},
      remove: { _ in }, removeAll: {})
    let relay = PushRelay(address: try RealLumkin.setting("RELAY_URL"))
    let store = try #require(UserDefaults(suiteName: "test-\(UUID().uuidString)"))
    let notifications = Notifications(
      phone: phone, key: key, team: "TEAM123456",
      relayAddress: RelayAddress(relay: relay, prove: prove, keychain: kept), store: store)

    notifications.registered(as: token)
    return notifications
  }

  func opened(_ server: LumkinServer) async throws -> Notifications {
    let notifications = try notifications()

    await notifications.check()
    try await notifications.refresh(from: server)
    return notifications
  }

  func received() async throws -> [UNMutableNotificationContent] {
    let tests = try #require(URL(string: try RealLumkin.setting("REDIRECTING_URL")))
    let (pushed, _) = try await URLSession.shared.data(
      from: tests.appending(path: "pushed/\(name)"))
    let payloads = try #require(JSONSerialization.jsonObject(with: pushed) as? [[String: Any]])

    return payloads.map {
      let content = UNMutableNotificationContent()
      content.userInfo = $0
      return content
    }
  }

  private func prove(_ text: String) async throws -> PushRelay.Proof {
    struct Asked: Encodable {
      let said: String
      let genuine: Bool
    }
    struct Made: Decodable {
      let key: String
      let proof: Data
    }

    proved += 1
    if failures > 0 {
      failures -= 1
      throw URLError(.notConnectedToInternet)
    }
    let tests = try #require(URL(string: try RealLumkin.setting("REDIRECTING_URL")))
    var request = URLRequest(url: tests.appending(path: "prove"))
    request.httpMethod = "POST"
    request.httpBody = try JSONEncoder().encode(Asked(said: text, genuine: isGenuine))
    let (answer, _) = try await URLSession.shared.data(for: request)
    let made = try JSONDecoder().decode(Made.self, from: answer)

    return PushRelay.Proof(key: made.key, proof: made.proof)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct RelayTests {
  private let iphone = Iphone()
  private let working = NotificationsState(on: true, ready: true, canSetUp: true, relay: true)

  @Test func getsWhatLumkinSendsWithoutAnyoneSettingItUp() async throws {
    let server = try await RealLumkin.connected()
    let notifications = try await iphone.opened(server)

    #expect(notifications.state == working)
    #expect(notifications.card == nil)
    try await RealLumkin.say("And tomorrow?")
    try await until("It arrives") { try await !iphone.received().isEmpty }

    let content = try #require(try await iphone.received().last)
    try content.open(with: try #require(try iphone.key.read()))
    #expect(content.body == "Dentist at eleven.")
    #expect(content.threadIdentifier == "main")
    try await server.turnOffNotifications()
  }

  @Test func asksTheRelayOnceForEachPhone() async throws {
    let server = try await RealLumkin.connected()

    _ = try await iphone.opened(server)
    let later = try await iphone.opened(server)
    #expect(iphone.proved == 1)

    iphone.permission = .refused
    await later.check()
    try await later.refresh(from: server)
    #expect(try await !server.notifications().on)
    iphone.permission = .allowed
    await later.check()
    try await later.refresh(from: server)
    #expect(later.state == working)
    #expect(iphone.proved == 1)

    later.registered(as: Data(repeating: 205, count: 32))
    try await later.refresh(from: server)
    #expect(iphone.proved == 2)
    later.startOver()
    #expect(try iphone.kept.read() == nil)
    try await server.turnOffNotifications()
  }

  @Test func getsANewAddressWhenLumkinDroppedTheOldOne() async throws {
    let server = try await RealLumkin.connected()
    let notifications = try await iphone.opened(server)
    let first = try iphone.kept.read()

    try await server.turnOffNotifications()
    try await notifications.refresh(from: server)
    #expect(notifications.state == working)
    #expect(iphone.proved == 2)
    #expect(try iphone.kept.read() != first)
    try await server.turnOffNotifications()
  }

  @Test func keepsTryingAndAsksOnlyOnceAtATime() async throws {
    let server = try await RealLumkin.connected()
    let notifications = try iphone.notifications()

    iphone.failures = 1
    await notifications.check()
    let interrupted = Task { try await notifications.refresh(from: server) }
    try await until("It has failed once") { iphone.proved == 1 }
    interrupted.cancel()
    try await notifications.refresh(from: server)

    #expect(iphone.proved == 2)
    #expect(notifications.state == working)
    try await server.turnOffNotifications()
  }

  @Test func usesApplesKeyWhenSomeoneBuiltTheAppThemselves() async throws {
    let server = try await RealLumkin.connected()

    iphone.isGenuine = false
    let notifications = try await iphone.opened(server)
    try await notifications.refresh(from: server)

    #expect(iphone.proved == 1)
    #expect(
      notifications.state
        == NotificationsState(on: true, ready: false, canSetUp: true, relay: true))
    #expect(notifications.card != nil)
    try await server.turnOffNotifications()
  }

  @Test(arguments: [
    (#"{"on":false,"ready":false,"canSetUp":false,"relay":true}"#, true),
    (#"{"on":false,"ready":false,"canSetUp":false}"#, false),
  ])
  func worksForPeopleWhoCannotSetItUp(answer: String, works: Bool) throws {
    let state = try JSONDecoder().decode(NotificationsState.self, from: Data(answer.utf8))

    #expect(state.canWork(throughRelay: true) == works)
    #expect(!state.canWork(throughRelay: false))
  }
}
