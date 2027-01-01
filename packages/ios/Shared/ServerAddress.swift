import Foundation

nonisolated struct ServerAddress: Codable, Equatable {
  let url: URL

  init?(_ link: String) {
    guard
      let parts = URLComponents(string: link),
      let scheme = parts.scheme?.lowercased(),
      let host = parts.host?.lowercased(), !host.isEmpty,
      scheme == "https" || (scheme == "http" && host == "localhost"),
      parts.user == nil, parts.password == nil
    else { return nil }

    var origin = URLComponents()
    origin.scheme = scheme
    origin.host = host
    origin.port = parts.port == (scheme == "https" ? 443 : 80) ? nil : parts.port

    guard let url = origin.url else { return nil }
    self.url = url
  }

  var origin: String { url.absoluteString }

  var name: String {
    guard let host = url.host() else { return origin }
    return url.port.map { "\(host):\($0)" } ?? host
  }
}
