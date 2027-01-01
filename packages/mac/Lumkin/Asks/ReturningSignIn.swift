import Network
import SwiftUI

nonisolated struct ReturnAddress: Equatable {
  let port: UInt16
  let path: String
  let state: String?

  init?(in link: URL) {
    let query = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems
    guard let written = query?.first(where: { $0.name == "redirect_uri" })?.value,
      let address = URL(string: written), address.scheme == "http",
      address.host() == "127.0.0.1", let port = address.port.flatMap(UInt16.init(exactly:))
    else { return nil }

    self.port = port
    path = address.path()
    state = Self.state(in: link)
  }
}

nonisolated extension ReturnAddress {
  static func state(in link: URL) -> String? {
    URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?
      .first { $0.name == "state" }?.value
  }
}

nonisolated enum ReturningSignIn {
  private enum Event {
    case ready, returned(URL)
  }

  static func wait(
    at place: ReturnAddress, saying words: String, open: @MainActor () -> Void
  ) async throws -> URL {
    let (events, said) = AsyncThrowingStream<Event, any Error>.makeStream()
    let settings = NWParameters.tcp
    settings.allowLocalEndpointReuse = true
    settings.requiredLocalEndpoint = .hostPort(
      host: .ipv4(.loopback), port: .init(integerLiteral: place.port))
    let listener = try NWListener(using: settings)
    defer { listener.cancel() }

    listener.stateUpdateHandler = { state in
      switch state {
      case .ready: said.yield(.ready)
      case .failed(let error), .waiting(let error): said.finish(throwing: error)
      default: break
      }
    }
    listener.newConnectionHandler = { connection in
      connection.start(queue: .main)
      read(from: connection) { line in
        let address = returned(in: line, to: place)
        let answer = address == nil ? response(404, "") : response(200, words)

        connection.send(
          content: answer,
          completion: .contentProcessed { _ in
            connection.cancel()
            if let address { said.yield(.returned(address)) }
          })
      }
    }
    listener.start(queue: .main)

    for try await event in events {
      switch event {
      case .ready: await open()
      case .returned(let address): return address
      }
    }
    throw CancellationError()
  }

  private static func read(
    from connection: NWConnection, after start: Data = Data(),
    then use: @escaping @Sendable (String) -> Void
  ) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { data, _, isOver, _ in
      let heard = start + (data ?? Data())

      if heard.contains("\r\n\r\n".utf8) {
        use(String(decoding: heard.prefix { $0 != 13 }, as: UTF8.self))
      } else if isOver || data == nil || heard.count > 65_536 {
        connection.cancel()
      } else {
        read(from: connection, after: heard, then: use)
      }
    }
  }

  private static func returned(in line: String, to place: ReturnAddress) -> URL? {
    let parts = line.split(separator: " ")
    guard parts.count == 3, parts[0] == "GET",
      let address = URL(string: "http://127.0.0.1:\(place.port)\(parts[1])"),
      address.path() == place.path, ReturnAddress.state(in: address) == place.state
    else { return nil }

    return address
  }

  private static func response(_ status: Int, _ words: String) -> Data {
    let page = Data(words.utf8)
    let head = [
      "HTTP/1.1 \(status) \(status == 200 ? "OK" : "Not Found")",
      "Content-Type: text/plain; charset=utf-8", "Content-Length: \(page.count)",
      "Cache-Control: no-store", "Referrer-Policy: no-referrer", "Connection: close",
    ]
    return Data((head.joined(separator: "\r\n") + "\r\n\r\n").utf8) + page
  }
}

extension CardPage {
  static let finishesSignIns = true
  static let openElsewhere: OpensElsewhere = {
    try await $0.openElsewhere($1, with: $2)
  }

  func openElsewhere(_ link: URL, with openURL: OpenURLAction) async throws {
    guard let server, let place = ReturnAddress(in: link) else { return openURL(link) }

    let returned: URL
    do {
      returned = try await ReturningSignIn.wait(
        at: place, saying: String(words: .Words.appConnectGoBack)
      ) { openURL(link) }
    } catch is NWError {
      await leaveSignInToYou()
      return openURL(link)
    }

    NSApp.activate()
    do {
      try await server.finishChatGPTSignIn(with: returned)
    } catch {
      startAgain()
      throw error
    }
    finish()
  }
}
