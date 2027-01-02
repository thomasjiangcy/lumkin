import Foundation

nonisolated struct NotificationsState: Decodable, Equatable {
  let on: Bool
  let ready: Bool
  let canSetUp: Bool
  var relay: Bool?

  func canWork(throughRelay: Bool) -> Bool {
    ready || canSetUp || (relay == true && throughRelay)
  }
}

nonisolated enum PushDevice: Encodable, Equatable {
  struct Direct: Encodable, Equatable {
    let token: String
    let app: String
    let team: String
    let sandbox: Bool
    let key: Data
  }

  struct Relayed: Encodable, Equatable {
    let address: String
    let key: Data
  }

  case direct(Direct)
  case relayed(Relayed)

  func encode(to encoder: any Encoder) throws {
    switch self {
    case .direct(let device): try device.encode(to: encoder)
    case .relayed(let device): try device.encode(to: encoder)
    }
  }
}
