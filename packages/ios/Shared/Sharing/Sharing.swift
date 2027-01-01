import Foundation
import Observation

@Observable
final class Sharing {
  enum Problem {
    case notConnected, notSent
  }

  private struct Message {
    let key = UUID().uuidString
    let text: String
    let files: [SentFile]
  }

  var words: String
  let link: SharedLink?
  let attachments: Attachments
  private(set) var problem: Problem?
  private(set) var isSending = false
  private(set) var isSent = false

  @ObservationIgnored private let server: LumkinServer
  @ObservationIgnored private let copies: URL
  @ObservationIgnored private var tried: Message?
  @ObservationIgnored private var sending: Task<Void, Never>?

  init(_ shared: Shared, on server: LumkinServer) {
    self.server = server
    copies = Aside.directory.appending(path: UUID().uuidString)
    words = shared.words
    link = shared.link
    attachments = Attachments(source: .lumkin(server, kept: KeptFiles(directory: copies)))
    attachments.add(shared.files)
    if shared.hasTooMany { attachments.say(Attachments.tooMany) }
  }

  func check() async {
    do {
      let read = try await server.read("main", after: Int(Int32.max))
      Language.follow(read.language)
    } catch LumkinServer.Failure.signedOut {
      problem = .notConnected
    } catch {}
  }

  func send() {
    guard !isSending else { return }

    isSending = true
    problem = nil
    sending = Task {
      let awake = StaysAwake()
      defer {
        awake.end()
        isSending = false
      }

      await attachments.settle()
      guard attachments.canSend, !Task.isCancelled else { return }
      await deliver(message)
    }
  }

  func close() {
    sending?.cancel()
    attachments.discard()
    try? FileManager.default.removeItem(at: copies)
  }

  private var message: Message {
    let text = [words.trimmed, link?.words ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
    let files = attachments.files
    if let tried, tried.text == text, tried.files == files { return tried }

    return Message(text: text, files: files)
  }

  private func deliver(_ message: Message) async {
    tried = message

    do {
      _ = try await LumkinServer.persistently {
        try await server.say(
          message.text, files: message.files, key: message.key, in: "main")
      }
      isSent = true
    } catch LumkinServer.Failure.signedOut {
      problem = .notConnected
    } catch {
      problem = .notSent
    }
  }
}
