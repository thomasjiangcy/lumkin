import Foundation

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
