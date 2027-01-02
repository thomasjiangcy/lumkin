import Foundation

nonisolated struct PushRelay {
  enum Failure: Error {
    case notGenuine
    case unexpected(status: Int)
  }

  struct Proof {
    let key: String
    let proof: Data
  }

  private struct Challenge: Decodable {
    let challenge: String
  }

  private struct Registration: Encodable {
    let token: String
    let challenge: String
    let key: String
    let proof: Data
  }

  private struct Registered: Decodable {
    let address: String
  }

  private struct Refusal: Decodable {
    let reason: String
  }

  static let lumkin = PushRelay(address: "https://push.heylumkin.com")

  private static let network: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 15
    return URLSession(configuration: configuration)
  }()

  let address: String

  func register(
    _ token: String, proving prove: (String) async throws -> Proof
  ) async throws -> String {
    let asked = try await send(try request("v1/challenge"))
    let challenge = try JSONDecoder().decode(Challenge.self, from: asked).challenge
    let proved = try await prove("\(challenge) \(token)")

    var request = try request("v1/register")
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(
      Registration(token: token, challenge: challenge, key: proved.key, proof: proved.proof))

    return try JSONDecoder().decode(Registered.self, from: try await send(request)).address
  }

  private func request(_ path: String) throws -> URLRequest {
    guard let url = URL(string: "\(address)/\(path)") else { throw URLError(.badURL) }

    return URLRequest(url: url)
  }

  private func send(_ request: URLRequest) async throws -> Data {
    let (body, response) = try await Self.network.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0

    if status == 200 { return body }
    if (try? JSONDecoder().decode(Refusal.self, from: body))?.reason == "not-genuine" {
      throw Failure.notGenuine
    }
    throw Failure.unexpected(status: status)
  }
}
