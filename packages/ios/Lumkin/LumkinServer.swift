import Foundation

nonisolated struct Session: Codable, Equatable {
  let address: ServerAddress
  let token: String
}

nonisolated private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

nonisolated struct LumkinServer {
  enum Failure: Error {
    case codeRefused
    case signedOut
    case unexpected(status: Int)
  }

  private struct Connecting: Encodable {
    let code: String
  }

  private struct Connected: Decodable {
    let session: String
  }

  private static let network: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 15
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    return URLSession(configuration: configuration)
  }()

  let address: ServerAddress

  func openSession(with code: String, on device: String) async throws -> Session {
    var request = request("POST", "sign-in/ios")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Lumkin (\(device))", forHTTPHeaderField: "User-Agent")
    request.httpBody = try JSONEncoder().encode(Connecting(code: code))
    let (body, status) = try await send(request)

    switch status {
    case 200:
      let opened = try JSONDecoder().decode(Connected.self, from: body)
      return Session(address: address, token: opened.session)
    case 400: throw Failure.codeRefused
    default: throw Failure.unexpected(status: status)
    }
  }

  func check(_ session: Session) async throws {
    let (_, status) = try await send(request("GET", "connections", as: session))

    switch status {
    case 200: return
    case 401: throw Failure.signedOut
    default: throw Failure.unexpected(status: status)
    }
  }

  func end(_ session: Session) async throws {
    let (_, status) = try await send(request("POST", "sign-out", as: session))

    if status != 204 { throw Failure.unexpected(status: status) }
  }

  private func request(_ method: String, _ path: String, as session: Session? = nil) -> URLRequest {
    var request = URLRequest(url: address.url.appending(path: path))
    request.httpMethod = method
    request.setValue(address.origin, forHTTPHeaderField: "Origin")
    if let session {
      request.setValue("__Host-lumkin_session=\(session.token)", forHTTPHeaderField: "Cookie")
    }
    return request
  }

  private func send(_ request: URLRequest) async throws -> (Data, Int) {
    let (body, response) = try await Self.network.data(for: request, delegate: NoRedirects())
    guard let response = response as? HTTPURLResponse else {
      throw URLError(.badServerResponse)
    }
    return (body, response.statusCode)
  }
}
