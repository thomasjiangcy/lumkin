import Foundation
import Observation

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
  @ObservationIgnored private let relayAddress: RelayAddress
  @ObservationIgnored private let store: UserDefaults
  @ObservationIgnored private var told: PushDevice?

  private static let putOff = "notifications-put-off"

  init(
    phone: Phone = .this, key: SealingKey = .shared, team: String? = Team.id,
    relayAddress: RelayAddress = RelayAddress(prove: AppAttest.prove),
    store: UserDefaults = .standard
  ) {
    self.phone = phone
    self.key = key
    self.team = team
    self.relayAddress = relayAddress
    self.store = store
    isPutOff = store.bool(forKey: Self.putOff)
  }

  var canTurnOn: Bool {
    guard let state, let permission else { return false }

    return permission != .allowed && state.canWork(throughRelay: relayAddress.isPossible)
  }

  var isOffered: Bool { canTurnOn && permission == .notAsked && !isPutOff }

  var card: OpenCard? {
    guard let state, state.on, !state.ready, state.canSetUp, !usesRelay(state) else { return nil }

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

  func refresh(from server: LumkinServer) async throws {
    let now = try await server.notifications()

    state = now
    switch permission {
    case .allowed:
      guard let token else { return }
      if usesRelay(now), now.on, relayAddress.isGiven(for: token) { return }

      if usesRelay(now), try await giveAddress(for: token, to: server) { break }
      guard let device = try device(for: token), !now.on || device != told else { return }

      try await server.turnOnNotifications(for: device)
      told = device
      try relayAddress.takenBack(for: token)
    case .refused where now.on:
      try await server.turnOffNotifications()
      told = nil
      if let token { try relayAddress.takenBack(for: token) }
    default: return
    }
    state = try await server.notifications()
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
    try? relayAddress.forget()
    phone.removeAll()
    phone.unregister()
  }

  private func usesRelay(_ state: NotificationsState) -> Bool {
    state.relay == true && relayAddress.isPossible
  }

  private func giveAddress(for token: String, to server: LumkinServer) async throws -> Bool {
    if relayAddress.isGiven(for: token) { try relayAddress.forget() }
    guard let address = try await relayAddress.address(for: token) else { return false }
    try Task.checkCancellation()

    try await server.turnOnNotifications(
      for: .relayed(.init(address: address, key: try key.readOrMake().bytes)))
    try relayAddress.given(for: token)
    told = nil
    return true
  }

  private func device(for token: String) throws -> PushDevice? {
    guard let team, let app = Bundle.main.bundleIdentifier else { return nil }

    #if DEBUG
      let sandbox = true
    #else
      let sandbox = false
    #endif
    return .direct(
      .init(token: token, app: app, team: team, sandbox: sandbox, key: try key.readOrMake().bytes))
  }
}
