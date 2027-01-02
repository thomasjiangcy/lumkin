import Foundation

nonisolated struct OpenCard: Identifiable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  enum Mark {
    case flame, openai, anthropic, google, telegram, parallel, archive, audioLines
    case appWindow, armchair, bell, calendarDays, globe, hardDrive, image, keyRound, laptop,
      messageCircle, monitorSmartphone, pcCase, smartphone
    case tablet, userPlus
  }

  let id: String
  let mark: Mark
  let title: String
  let path: String
  let needsPasskey: Bool
  let isProblem: Bool
  let isWorking: Bool

  var closesItself: Bool { path.hasPrefix("reconnect/") }

  init(
    id: String, mark: Mark, title: String, path: String? = nil, needsPasskey: Bool = false,
    isProblem: Bool = false, isWorking: Bool = false
  ) {
    self.id = id
    self.mark = mark
    self.title = title
    self.path = path ?? "asks/\(id)"
    self.needsPasskey = needsPasskey
    self.isProblem = isProblem
    self.isWorking = isWorking
  }

  static func logo(of provider: String?) -> Mark {
    switch provider {
    case "claude_plan", "anthropic_api": .anthropic
    case "google_api": .google
    default: .openai
    }
  }

  static func name(of provider: String?) -> String? {
    guard let provider, FailureWords.providers.contains(provider) else { return nil }
    let service = String(words: FailureWords.service(of: provider))

    return String(
      words: provider.hasSuffix("_plan")
        ? Words.namesPlan(service: service) : Words.namesApi(service: service))
  }
}
