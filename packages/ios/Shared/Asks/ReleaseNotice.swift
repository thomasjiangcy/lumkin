import Foundation

nonisolated struct ReleaseNotice: Decodable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  enum Step: String, Decodable {
    case ready, updating, failed
  }

  enum Answer: String {
    case update, skip
  }

  let version: String
  let running: String
  let news: [String]
  let step: Step

  static let card = "release"

  static func short(_ version: String) -> String {
    version.hasSuffix(".0") ? String(version.dropLast(2)) : version
  }

  var card: OpenCard {
    OpenCard(id: Self.card, mark: .flame, title: title, isWorking: step == .updating)
  }

  private var title: String {
    switch step {
    case .ready: String(words: Words.releaseAsk)
    case .updating: String(words: Words.releaseUpdating)
    case .failed: String(words: Words.releaseFailed)
    }
  }
}
