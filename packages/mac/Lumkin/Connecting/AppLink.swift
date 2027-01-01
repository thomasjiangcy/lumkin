import Foundation

nonisolated enum AppLink: Equatable {
  case connect(ServerAddress)
  case connected(code: String, state: String)
  case shared

  init?(_ url: URL) {
    guard url.scheme == "lumkin" else { return nil }

    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let value = { (name: String) in query.first { $0.name == name }?.value }

    switch url.host() {
    case "connect":
      guard let address = value("server").flatMap({ ServerAddress($0) }) else { return nil }
      self = .connect(address)
    case "connected":
      guard let code = value("code"), let state = value("state") else { return nil }
      self = .connected(code: code, state: state)
    case "shared": self = .shared
    default: return nil
    }
  }

  static let toShared = URL(string: "lumkin://shared")
}
