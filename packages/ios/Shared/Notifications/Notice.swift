import CryptoKit
import Foundation
import UserNotifications

nonisolated struct Notice: Decodable {
  struct Said: Equatable {
    var title = "Lumkin"
    var subtitle = ""
    let body: String
  }

  enum Place: Equatable {
    case message(thread: String, event: String)
    case signIn(String)
  }

  let kind: String
  var language: String?
  var thread: String?
  var event: String?
  var name: String?
  var note: Bool?
  var topic: String?
  var text: String?
  var about: UpcomingEvent?
  var signIn: String?
  var device: Device?

  init(sealed: String, key: SymmetricKey) throws {
    let box = try AES.GCM.SealedBox(combined: Data(base64Encoded: sealed) ?? Data())
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    self = try decoder.decode(Self.self, from: AES.GCM.open(box, using: key))
  }

  var place: Place? {
    if let signIn { return .signIn(signIn) }
    guard let thread, let event else { return nil }

    return .message(thread: thread, event: event)
  }

  func said(on clock: Clock = Clock()) -> Said {
    typealias Words = LocalizedStringResource.Words

    let text = MarkdownBlock.lines(in: text ?? "").joined(separator: "\n")

    switch kind {
    case "sign-in":
      return Said(
        title: device.map { String(words: Words.newSignInTitle(device: $0.name)) } ?? "Lumkin",
        body: String(words: Words.newSignInWasItYou))
    case "failed":
      return Said(
        body: String(words: name.map { Words.failuresRun(name: $0) } ?? Words.failuresNoReply))
    case "reminder":
      let when = about.map { clock.words(for: $0, sentAt: clock.now) }
      return Said(
        title: about?.title ?? name ?? String(words: Words.threadReminder),
        body: [when, text].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: "\n"))
    case "card":
      let title =
        note == true
        ? name.map { Words.shareKnow(group: $0) } ?? Words.shareKnowGroup
        : name.map { Words.shareWith(group: $0) } ?? Words.shareWithGroup
      return Said(title: String(words: title), body: text)
    case "message":
      return Said(title: name ?? "Lumkin", body: text)
    default:
      return Said(subtitle: topic.map(MarkdownBlock.plain) ?? "", body: text)
    }
  }
}

nonisolated extension Notice.Place {
  private static let keys = (thread: "thread", event: "event", signIn: "signIn")

  init?(_ content: UNNotificationContent, key: SymmetricKey? = nil) {
    let told = content.userInfo

    if let signIn = told[Self.keys.signIn] as? String {
      self = .signIn(signIn)
    } else if let thread = told[Self.keys.thread] as? String,
      let event = told[Self.keys.event] as? String
    {
      self = .message(thread: thread, event: event)
    } else if let key, let sealed = told["sealed"] as? String,
      let place = try? Notice(sealed: sealed, key: key).place
    {
      self = place
    } else {
      return nil
    }
  }

  var userInfo: [String: String] {
    switch self {
    case .message(let thread, let event): [Self.keys.thread: thread, Self.keys.event: event]
    case .signIn(let id): [Self.keys.signIn: id]
    }
  }
}

nonisolated extension UNMutableNotificationContent {
  func open(with key: SymmetricKey) throws {
    guard let sealed = userInfo["sealed"] as? String else { return }

    let notice = try Notice(sealed: sealed, key: key)
    Language.follow(notice.language)
    let said = notice.said()

    title = said.title
    subtitle = said.subtitle
    body = said.body
    threadIdentifier = notice.signIn ?? notice.thread ?? ""
    userInfo = notice.place?.userInfo ?? [:]
  }
}
