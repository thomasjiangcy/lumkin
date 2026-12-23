nonisolated struct Service: Decodable, Equatable {
  let kind: String
  var provider: String?
  var account: String?
  var refused: Bool?
  var problem: String?

  var isModel: Bool { kind == "model" }

  var broken: OpenCard? {
    switch kind {
    case "model" where refused == true:
      card(OpenCard.logo(of: provider), "\(named(in: connectionNames)) is disconnected")
    case "telegram" where refused == true:
      card(.telegram, "\(account.map { "@\($0)" } ?? "Telegram") is disconnected")
    case "transcription" where problem != nil && provider != "local":
      card(
        .audioLines,
        "\(named(in: Self.transcribers)) \(problem == "account" ? "needs your attention" : "is disconnected")"
      )
    default: nil
    }
  }

  private func card(_ mark: OpenCard.Mark, _ title: String) -> OpenCard {
    OpenCard(
      id: "reconnect-\(kind)", mark: mark, title: title, path: "reconnect/\(kind)", isProblem: true)
  }

  private func named(in names: [String: String]) -> String {
    provider.flatMap { names[$0] } ?? (isModel ? "Your model" : "Transcription")
  }

  private static let transcribers = ["cloudflare_workers_ai": "Cloudflare"]
}

nonisolated extension [Service] {
  func broken(inMain: Bool) -> [OpenCard] {
    let first = OpenCard(
      id: "first-model", mark: .flame, title: "Connect a provider", path: "reconnect/model")
    let shown = filter { inMain || $0.isModel }

    return (contains(where: \.isModel) ? [] : [first]) + shown.compactMap(\.broken)
  }
}
