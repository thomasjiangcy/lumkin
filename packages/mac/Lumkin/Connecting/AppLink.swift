import Foundation

nonisolated enum AppLink: Equatable {
  case connect(ServerAddress)
  case connected(code: String, state: String)
  case shared(UUID)

  init?(_ url: URL) {
    guard url.scheme == "lumkin",
      let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    else { return nil }
    let value = { (name: String) in query.first { $0.name == name }?.value }

    switch url.host() {
    case "connect":
      guard let address = value("server").flatMap({ ServerAddress($0) }) else { return nil }
      self = .connect(address)
    case "connected":
      guard let code = value("code"), let state = value("state") else { return nil }
      self = .connected(code: code, state: state)
    case "shared":
      guard let id = value("id").flatMap(UUID.init(uuidString:)) else { return nil }
      self = .shared(id)
    default: return nil
    }
  }

  static func toShared(_ id: UUID) -> URL? {
    URL(string: "lumkin://shared?id=\(id.uuidString)")
  }
}
