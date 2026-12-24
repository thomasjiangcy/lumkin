import Foundation

nonisolated struct OpenCard: Decodable, Identifiable, Equatable {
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
    let (mark, title): (Mark, String) =
      switch kind {
      case "model": (.flame, "Connect a model to think with")
      case "search": (.globe, "Get more web searches")
      case "google": (.google, "Connect Google")
      case "telegram": (.telegram, "Connect Telegram")
      case "large-files": (.telegram, "Download big files from Telegram")
      case "transcription": (.audioLines, "Let Lumkin transcribe audio")
      case "files": (.hardDrive, "Where files are kept")
      case "machine": (.pcCase, "Add a machine")
      case "ios": (.tabletSmartphone, "Connect the Lumkin app")
      case "sign-ins": (.monitorSmartphone, "Where you're signed in")
      case "invite": (.userPlus, "Invite \(try ask.decode(String.self, forKey: .name))")
      case "switch-model": Self.switching(to: try ask.decode(Subject.self, forKey: .to))
      case "disconnect": Self.disconnecting(try ask.decode(Subject.self, forKey: .from))
      case "permission":
        (.google, Self.permission(try ask.decode(String.self, forKey: .permission)))
      default: (.flame, "Lumkin needs something from you")
      }

    self.init(
      id: try ask.decode(String.self, forKey: .id), mark: mark, title: title,
      needsPasskey: kind == "ios")
  }

  private static func switching(to model: Subject) -> (Mark, String) {
    let provider = named(model.provider, in: connectionNames)
    let question =
      switch model.name {
      case nil: "Switch to your \(provider)?"
      case "": "Switch back to your \(provider)'s own model?"
      case let name?: "Switch to \(name)?"
      }

    return (logo(of: model.provider), question)
  }

  private static func permission(_ asked: String) -> String {
    switch asked {
    case "read_email": "Let Lumkin read your email?"
    case "write_drafts": "Let Lumkin write drafts?"
    case "organize_email": "Let Lumkin tidy your email?"
    case "read_calendars": "Let Lumkin see your calendars?"
    case "change_events": "Let Lumkin change your calendar?"
    default: "Let Lumkin do one more thing?"
    }
  }

  private static func disconnecting(_ what: Subject) -> (Mark, String) {
    switch what.kind {
    case "google": (.google, "Disconnect \(what.account ?? "Google")?")
    case "model":
      (logo(of: what.provider), "Disconnect your \(named(what.provider, in: credentialNames))?")
    case "search": (.parallel, "Disconnect Parallel?")
    case "transcription": (.audioLines, "Turn off transcription?")
    case "telegram": (.telegram, "Disconnect \(what.account.map { "@\($0)" } ?? "Telegram")?")
    case "machine": (.pcCase, "Remove \(what.name ?? "this machine")?")
    default: (.flame, "Disconnect this?")
    }
  }

  static func logo(of provider: String?) -> Mark {
    ["claude_plan", "anthropic_api"].contains(provider) ? .anthropic : .openai
  }

  private static func named(_ provider: String?, in names: [String: String]) -> String {
    provider.flatMap { names[$0] } ?? "model"
  }
}

nonisolated private let credentialNames = connectionNames.merging(
  ["anthropic_api": "Anthropic API key", "openai_api": "OpenAI API key"]
) { $1 }
