import AVFoundation
import Foundation

nonisolated struct Session: Codable, Equatable {
  let address: ServerAddress
  let token: String
}

nonisolated private struct Update: Decodable {
  let type: String

  var isAboutThreads: Bool {
    [
      "listening", "thread-changed", "settings-changed", "connections-changed", "sign-ins-changed",
      "nook-changed", "release-changed",
    ]
    .contains(type)
  }
}

nonisolated private class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

nonisolated private final class Uploading: NoRedirects, @unchecked Sendable {
  private let told: @MainActor (Double) -> Void

  init(told: @escaping @MainActor (Double) -> Void) { self.told = told }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData bytes: Int64,
    totalBytesSent sent: Int64, totalBytesExpectedToSend all: Int64
  ) {
    let done = all > 0 ? Double(sent) / Double(all) : 0
    Task { await told(done) }
  }
}

nonisolated struct LumkinServer {
  enum Failure: Error {
    case codeRefused
    case signedOut
    case tooLarge
    case unexpected(status: Int)
  }

  private struct Connecting: Encodable {
    let code: String
  }

  private struct Connected: Decodable {
    let session: String
  }

  private static let cookie = "__Host-lumkin_session"
  private static let network = connection(timeout: 15)
  private static let listening = connection(timeout: 45)
  private static let files = connection(timeout: 60)
  private static let transcribing = connection(timeout: 10 * 60)

  private static func connection(timeout: TimeInterval) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeout
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    return URLSession(configuration: configuration)
  }

  struct Received: Decodable {
    let id: String
    let createdAt: Date
  }

  private struct Started: Decodable {
    let id: String
  }

  private struct Content: Encodable {
    struct Part: Encodable {
      let type: String
      var text: String?
      var hash: String?
      var name: String?
      var dimensions: SentFile.Dimensions?
      var seconds: Int?
      var recorded: Bool?
    }

    let content: [Part]
  }

  struct Uploaded: Decodable {
    let hash: String
    let mediaType: String
  }

  let address: ServerAddress

  func openSession(with code: String, on device: String) async throws -> Session {
    var request = request("POST", "sign-in/ios")
    request.setValue("Lumkin (\(device))", forHTTPHeaderField: "User-Agent")
    try request.setBody(Connecting(code: code))
    let (body, status) = try await send(request)

    switch status {
    case 200:
      let opened = try JSONDecoder().decode(Connected.self, from: body)
      return Session(address: address, token: opened.session)
    case 400: throw Failure.codeRefused
    default: throw Failure.unexpected(status: status)
    }
  }

  func read(_ thread: String, after seq: Int?, as session: Session) async throws -> ThreadRead {
    try await get(
      "threads/\(thread)/events", [URLQueryItem(name: "after", value: seq.map(String.init))],
      as: session)
  }

  func readEarlier(
    _ thread: String, before seq: Int, showSteps: Bool, as session: Session
  ) async throws -> EarlierEvents {
    try await get(
      "threads/\(thread)/events/earlier",
      [
        URLQueryItem(name: "before", value: String(seq)),
        URLQueryItem(name: "showSteps", value: String(showSteps)),
      ], as: session)
  }

  func markRead(_ thread: String, upTo seq: Int, as session: Session) async throws {
    var request = request("POST", "threads/\(thread)/read", as: session)
    try request.setBody(["upTo": seq])
    let (_, status) = try await send(request)

    try Self.check(status, is: 204)
  }

  func startThread(on event: String, as session: Session) async throws -> String {
    var request = request("POST", "threads", as: session)
    try request.setBody(["parentEventId": event])
    let (body, status) = try await send(request)
    try Self.check(status, is: 200)

    return try Self.decoder.decode(Started.self, from: body).id
  }

  func say(
    _ text: String, files: [SentFile] = [], key: String, in thread: String, as session: Session
  ) async throws -> Received {
    var request = request("POST", "threads/\(thread)/messages", as: session)
    request.setValue(key, forHTTPHeaderField: "Idempotency-Key")
    let words = text.isEmpty ? [] : [Content.Part(type: "text", text: text)]
    let attached = files.map {
      Content.Part(
        type: "file", hash: $0.hash, name: $0.name, dimensions: $0.dimensions,
        seconds: $0.seconds, recorded: $0.recorded)
    }
    try request.setBody(Content(content: words + attached))
    let (body, status) = try await send(request)
    try Self.check(status, is: 202)

    return try Self.decoder.decode(Received.self, from: body)
  }

  @MainActor static func persistently<Answer>(
    _ ask: () async throws -> Answer
  ) async throws -> Answer {
    var triesLeft = 2

    while true {
      do {
        return try await ask()
      } catch Failure.signedOut {
        throw Failure.signedOut
      } catch {
        guard triesLeft > 0 else { throw error }

        triesLeft -= 1
        try await Task.sleep(for: .seconds(1))
      }
    }
  }

  func stop(_ thread: String, as session: Session) async throws {
    let (_, status) = try await send(request("POST", "threads/\(thread)/stop", as: session))

    try Self.check(status, is: 204)
  }

  func press(_ letter: Letter, _ press: Letter.Press, as session: Session) async throws {
    let path = "held/\(letter.id)"
    var request =
      switch press {
      case .approve: request("POST", "\(path)/approve", as: session)
      case .undo: request("POST", "\(path)/undo", as: session)
      case .discard: request("POST", "\(path)/discard", as: session)
      case .answer: request("POST", "\(path)/answer", as: session)
      }
    if case .answer(let choice) = press { try request.setBody(["choice": choice]) }
    let (_, status) = try await send(request)

    try Self.check(status, is: 204)
  }

  func services(as session: Session) async throws -> [Service] {
    try await get("connections", [], as: session)
  }

  func newSignIns(as session: Session) async throws -> [NewSignIn] {
    let signIns: [NewSignIn] = try await get("sign-ins", [], as: session)

    return signIns.filter(\.unconfirmed)
  }

  func release(as session: Session) async throws -> ReleaseNotice? {
    try await get("release", [], as: session)
  }

  func answer(
    _ release: ReleaseNotice, _ answer: ReleaseNotice.Answer, as session: Session
  ) async throws {
    let (_, status) = try await send(
      request("POST", "release/\(release.version)/\(answer.rawValue)", as: session))

    if status != 404 { try Self.check(status, is: 204) }
  }

  func nooks(as session: Session) async throws -> [Nook] {
    try await get("api/nooks", [], as: session)
  }

  func page(of nook: String, inside path: String) -> URL {
    URL(string: "nooks/\(nook)\(path)", relativeTo: address.url)?.absoluteURL ?? address.url
  }

  func notifications(as session: Session) async throws -> NotificationsState {
    try await get("notifications", [], as: session)
  }

  func turnOnNotifications(for device: PushDevice, as session: Session) async throws {
    var request = request("PUT", "notifications", as: session)
    try request.setBody(device)
    let (_, status) = try await send(request)

    try Self.check(status, is: 204)
  }

  func turnOffNotifications(as session: Session) async throws {
    let (_, status) = try await send(request("DELETE", "notifications", as: session))

    try Self.check(status, is: 204)
  }

  func answer(
    _ signIn: NewSignIn, _ answer: NewSignIn.Answer, as session: Session
  ) async throws {
    let path = "sign-ins/\(signIn.id)"
    let request =
      switch answer {
      case .mine: request("POST", "\(path)/confirm", as: session)
      case .notMine: request("DELETE", path, as: session)
      }
    let (_, status) = try await send(request)

    if status != 404 { try Self.check(status, is: 204) }
  }

  func download(_ hash: String, as session: Session) async throws -> URL {
    try await download(from: "files/\(hash)", as: session)
  }

  func download(_ file: TouchedFile, as session: Session) async throws -> URL {
    try await download(from: "threads/\(file.thread)/step-files/\(file.event)", as: session)
  }

  private func download(from path: String, as session: Session) async throws -> URL {
    let (file, response) = try await Self.files.download(
      for: request("GET", path, as: session), delegate: NoRedirects())
    try Self.check(try Self.status(of: response), is: 200)

    return file
  }

  func upload(
    _ file: URL, mediaType: String, as session: Session,
    told: @escaping @MainActor (Double) -> Void
  ) async throws -> Uploaded {
    var request = request("POST", "files", as: session)
    request.setValue(mediaType, forHTTPHeaderField: "Content-Type")
    let (body, response) = try await Self.files.upload(
      for: request, fromFile: file, delegate: Uploading(told: told))
    let status = try Self.status(of: response)
    if status == 413 { throw Failure.tooLarge }
    try Self.check(status, is: 201)

    return try Self.decoder.decode(Uploaded.self, from: body)
  }

  func transcribe(
    _ recording: URL, mediaType: String, as session: Session
  ) async throws -> SentFile.Transcript {
    var request = request("POST", "transcripts", as: session)
    request.setValue(mediaType, forHTTPHeaderField: "Content-Type")
    let (body, response) = try await Self.transcribing.upload(
      for: request, fromFile: recording, delegate: NoRedirects())
    try Self.check(try Self.status(of: response), is: 200)

    return try Self.decoder.decode(SentFile.Transcript.self, from: body)
  }

  func page(of card: OpenCard) -> URL { address.url.appending(path: card.path) }

  func startSignIn(
    at path: String, for ask: String? = nil, as session: Session
  ) async throws -> URL {
    var request = request("GET", path, as: session)
    request.url?.append(
      queryItems: [URLQueryItem(name: "app", value: nil)]
        + (ask.map { [URLQueryItem(name: "ask", value: $0)] } ?? []))
    let (_, response) = try await Self.network.data(for: request, delegate: NoRedirects())
    try Self.check(try Self.status(of: response), is: 302)

    guard
      let location = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location"),
      let next = URL(string: location), next.host() != nil
    else { throw URLError(.badServerResponse) }
    return next
  }

  func finishGoogleSignIn(with callback: URL, as session: Session) async throws {
    var request = request("GET", "connections/google/finish", as: session)
    guard let url = request.url,
      var address = URLComponents(url: url, resolvingAgainstBaseURL: true)
    else { throw URLError(.badURL) }

    address.percentEncodedQuery = callback.query(percentEncoded: true)
    request.url = address.url
    let (_, status) = try await send(request)
    try Self.check(status, is: 200)
  }

  func cookie(of session: Session) -> HTTPCookie? {
    let secure = address.url.scheme == "https" ? "; Secure" : ""
    let set = "\(Self.cookie)=\(session.token); Path=/; HttpOnly; SameSite=Lax\(secure)"

    return HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": set], for: address.url).first
  }

  func asset(_ hash: String, mediaType: String, as session: Session) -> AVURLAsset {
    AVURLAsset(
      url: address.url.appending(path: "files/\(hash)"),
      options: [
        AVURLAssetHTTPCookiesKey: [cookie(of: session)].compactMap(\.self),
        AVURLAssetOverrideMIMETypeKey: mediaType,
      ])
  }

  func updates(as session: Session) async throws -> AsyncThrowingStream<Void, any Error> {
    let request = request("GET", "updates", as: session)
    let (bytes, response) = try await Self.listening.bytes(for: request, delegate: NoRedirects())
    try Self.check(try Self.status(of: response), is: 200)

    return AsyncThrowingStream(bufferingPolicy: .bufferingNewest(1)) { updates in
      let reading = Task {
        do {
          for try await line in bytes.lines where line.hasPrefix("data:") {
            let update = try JSONDecoder().decode(
              Update.self, from: Data(line.dropFirst(5).utf8))
            if update.isAboutThreads { updates.yield() }
          }
          updates.finish()
        } catch {
          updates.finish(throwing: error)
        }
      }
      updates.onTermination = { _ in reading.cancel() }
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
      request.setValue("\(Self.cookie)=\(session.token)", forHTTPHeaderField: "Cookie")
    }
    return request
  }

  private func get<Answer: Decodable>(
    _ path: String, _ query: [URLQueryItem], as session: Session
  ) async throws -> Answer {
    var request = request("GET", path, as: session)
    request.url?.append(queryItems: query.filter { $0.value != nil })
    let (body, status) = try await send(request)
    try Self.check(status, is: 200)

    return try Self.decoder.decode(Answer.self, from: body)
  }

  private static var decoder: JSONDecoder {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    return decoder
  }

  private func send(_ request: URLRequest) async throws -> (Data, Int) {
    let (body, response) = try await Self.network.data(for: request, delegate: NoRedirects())

    return (body, try Self.status(of: response))
  }

  private static func status(of response: URLResponse) throws -> Int {
    guard let response = response as? HTTPURLResponse else {
      throw URLError(.badServerResponse)
    }
    return response.statusCode
  }

  private static func check(_ status: Int, is expected: Int) throws {
    if status == 401 { throw Failure.signedOut }
    if status != expected { throw Failure.unexpected(status: status) }
  }
}

nonisolated extension URLRequest {
  fileprivate mutating func setBody(_ body: some Encodable) throws {
    setValue("application/json", forHTTPHeaderField: "Content-Type")
    httpBody = try JSONEncoder().encode(body)
  }
}
