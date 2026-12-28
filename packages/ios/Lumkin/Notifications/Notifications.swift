import Foundation
import Observation

nonisolated struct NotificationsState: Decodable, Equatable {
  let on: Bool
  let ready: Bool
  let canSetUp: Bool
}

nonisolated struct PushDevice: Encodable, Equatable {
  let token: String
  let app: String
  let team: String
  let sandbox: Bool
  let key: Data
}

@Observable
final class Notifications {
  private(set) var permission: Phone.Permission?
  private(set) var state: NotificationsState?
  private(set) var token: String?
  private(set) var isPutOff: Bool
  var tapped: Notice.Place?

  @ObservationIgnored private let phone: Phone
  @ObservationIgnored private let key: SealingKey
  @ObservationIgnored private let team: String?
  @ObservationIgnored private let store: UserDefaults
  @ObservationIgnored private var told: PushDevice?

  private static let putOff = "notifications-put-off"

  init(
    phone: Phone = .this, key: SealingKey = .shared, team: String? = Team.id,
    store: UserDefaults = .standard
  ) {
    self.phone = phone
    self.key = key
    self.team = team
    self.store = store
    isPutOff = store.bool(forKey: Self.putOff)
  }

  var canTurnOn: Bool {
    guard let state, let permission else { return false }

    return permission != .allowed && (state.ready || state.canSetUp)
  }

  var isOffered: Bool { canTurnOn && permission == .notAsked && !isPutOff }

  var card: OpenCard? {
    guard let state, state.on, !state.ready, state.canSetUp else { return nil }

    return OpenCard(
      id: "notifications", mark: .bell, title: String(words: .Words.cardsNotifications),
      path: "reconnect/notifications")
  }

  func check() async {
    let now = await phone.permission()

    permission = now
    if now == .allowed { phone.register() }
  }

  func turnOn() async {
    if permission == .refused { return phone.openSettings() }

    await phone.ask()
    await check()
  }

  func putOff() {
    isPutOff = true
    store.set(true, forKey: Self.putOff)
  }

  func registered(as token: Data) {
    self.token = token.map { String(format: "%02x", $0) }.joined()
  }

  func refresh(as session: Session) async throws {
    let lumkin = LumkinServer(address: session.address)
    let now = try await lumkin.notifications(as: session)

    state = now
    switch permission {
    case .allowed:
      guard let device = try device(), !now.on || device != told else { return }

      try await lumkin.turnOnNotifications(for: device, as: session)
      told = device
    case .refused where now.on:
      try await lumkin.turnOffNotifications(as: session)
      told = nil
    default: return
    }
    state = try await lumkin.notifications(as: session)
  }

  func forget(where isOver: (Notice.Place) -> Bool) async { await phone.remove(isOver) }

  func startOver() {
    state = nil
    token = nil
    told = nil
    tapped = nil
    isPutOff = false
    store.removeObject(forKey: Self.putOff)
    try? key.forget()
    phone.removeAll()
    phone.unregister()
  }

  private func device() throws -> PushDevice? {
    guard let token, let team, let app = Bundle.main.bundleIdentifier else { return nil }

    #if DEBUG
      let sandbox = true
    #else
      let sandbox = false
    #endif
    return PushDevice(
      token: token, app: app, team: team, sandbox: sandbox, key: try key.readOrMake().bytes)
  }
}
