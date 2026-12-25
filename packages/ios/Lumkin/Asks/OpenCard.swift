import Foundation

nonisolated struct OpenCard: Decodable, Identifiable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  enum Mark {
    case flame, openai, anthropic, google, telegram, parallel, audioLines, globe, hardDrive
    case laptop, monitorSmartphone, pcCase, smartphone, tablet, tabletSmartphone, userPlus
  }

  private struct Subject: Decodable {
    var kind: String?
    var account: String?
    var provider: String?
    var name: String?
  }

  let id: String
  let mark: Mark
  let title: String
  let path: String
  let needsPasskey: Bool
  let isProblem: Bool

  var closesItself: Bool { path.hasPrefix("reconnect/") }

  private enum Key: CodingKey {
    case id, kind, name, to, from, permission
  }

  init(
    id: String, mark: Mark, title: String, path: String? = nil, needsPasskey: Bool = false,
    isProblem: Bool = false
  ) {
    self.id = id
    self.mark = mark
    self.title = title
    self.path = path ?? "asks/\(id)"
    self.needsPasskey = needsPasskey
    self.isProblem = isProblem
  }

  init(from decoder: any Decoder) throws {
    let ask = try decoder.container(keyedBy: Key.self)
    let kind = try ask.decode(String.self, forKey: .kind)
    let (mark, title): (Mark, LocalizedStringResource) =
      switch kind {
      case "model": (.flame, Words.cardsModel)
      case "search": (.globe, Words.cardsSearch)
      case "google": (.google, Words.cardsConnect(name: String(localized: Words.servicesGoogle)))
      case "telegram":
        (.telegram, Words.cardsConnect(name: String(localized: Words.servicesTelegram)))
      case "large-files": (.telegram, Words.cardsLargeFiles)
      case "transcription": (.audioLines, Words.cardsTranscription)
      case "files": (.hardDrive, Words.cardsFiles)
      case "machine": (.pcCase, Words.cardsMachine)
      case "ios": (.tabletSmartphone, Words.cardsApp)
      case "sign-ins": (.monitorSmartphone, Words.cardsSignIns)
      case "invite":
        (.userPlus, Words.cardsInvite(name: try ask.decode(String.self, forKey: .name)))
      case "switch-model": Self.switching(to: try ask.decode(Subject.self, forKey: .to))
      case "disconnect": Self.disconnecting(try ask.decode(Subject.self, forKey: .from))
      case "permission":
        (.google, Self.permission(try ask.decode(String.self, forKey: .permission)))
      default: (.flame, Words.cardsUnknown)
      }

    self.init(
      id: try ask.decode(String.self, forKey: .id), mark: mark,
      title: String(localized: title),
      needsPasskey: kind == "ios")
  }

  private static func switching(to model: Subject) -> (Mark, LocalizedStringResource) {
    let question =
      switch (model.name, name(of: model.provider)) {
      case (nil, let name?): Words.switchModelToYours(name: name)
      case ("", let name?): Words.switchModelToOwnModel(name: name)
      case (nil, nil), ("", nil): Words.switchModelUnknown
      case (let name?, _): Words.switchModelTo(name: name)
      }

    return (logo(of: model.provider), question)
  }

  private static func permission(_ asked: String) -> LocalizedStringResource {
    switch asked {
    case "read_email": Words.permissionCardReadEmail
    case "write_drafts": Words.permissionCardWriteDrafts
    case "organize_email": Words.permissionCardOrganizeEmail
    case "read_calendars": Words.permissionCardReadCalendars
    case "change_events": Words.permissionCardChangeEvents
    default: Words.permissionCardUnknown
    }
  }

  private static func disconnecting(_ what: Subject) -> (Mark, LocalizedStringResource) {
    switch what.kind {
    case "google":
      (.google, what.account.map { Words.disconnectTitle(name: $0) } ?? Words.disconnectUnknown)
    case "model": (logo(of: what.provider), disconnecting(model: what.provider))
    case "search":
      (.parallel, Words.disconnectTitle(name: String(localized: Words.servicesSearch)))
    case "transcription": (.audioLines, Words.disconnectTranscription)
    case "telegram":
      (
        .telegram,
        what.account.map { Words.disconnectTitle(name: "@\($0)") } ?? Words.disconnectUnknown
      )
    case "machine":
      (.pcCase, what.name.map { Words.disconnectMachine(name: $0) } ?? Words.disconnectUnknown)
    default: (.flame, Words.disconnectUnknown)
    }
  }

  private static func disconnecting(model provider: String?) -> LocalizedStringResource {
    guard let provider, FailureWords.providers.contains(provider) else {
      return Words.disconnectUnknown
    }
    let service = String(localized: FailureWords.service(of: provider))

    return provider.hasSuffix("_plan")
      ? Words.disconnectPlan(service: service) : Words.disconnectKey(service: service)
  }

  static func logo(of provider: String?) -> Mark {
    ["claude_plan", "anthropic_api"].contains(provider) ? .anthropic : .openai
  }

  static func name(of provider: String?) -> String? {
    guard let provider, FailureWords.providers.contains(provider) else { return nil }
    let service = String(localized: FailureWords.service(of: provider))

    return String(
      localized: provider.hasSuffix("_plan")
        ? Words.namesPlan(service: service) : Words.namesApi(service: service))
  }
}
