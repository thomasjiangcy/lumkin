import Foundation

nonisolated struct Service: Decodable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  let kind: String
  var provider: String?
  var account: String?
  var refused: Bool?
  var problem: String?

  var isModel: Bool { kind == "model" }

  var broken: OpenCard? {
    switch kind {
    case "model" where refused == true:
      card(
        OpenCard.logo(of: provider),
        OpenCard.name(of: provider).map { Words.reconnectDisconnected(name: $0) }
          ?? Words.reconnectUnknownModel)
    case "telegram" where refused == true:
      card(
        .telegram,
        Words.reconnectDisconnected(
          name: account.map { "@\($0)" } ?? String(words: Words.servicesTelegram)))
    case "google" where refused == true:
      card(
        .google,
        Words.reconnectDisconnected(name: account ?? String(words: Words.servicesGoogle)))
    case "whatsapp" where problem != nil:
      card(
        .messageCircle,
        Words.reconnectDisconnected(name: String(words: Words.servicesWhatsapp)))
    case "transcription" where problem != nil && provider != "local":
      card(
        .audioLines,
        problem == "account"
          ? Words.reconnectNeedsAttention(name: transcriber)
          : Words.reconnectDisconnected(name: transcriber))
    default: nil
    }
  }

  private var transcriber: String {
    String(
      words: provider == "cloudflare_workers_ai"
        ? Words.servicesCloudflare : Words.servicesTranscription)
  }

  private func card(_ mark: OpenCard.Mark, _ title: LocalizedStringResource) -> OpenCard {
    OpenCard(
      id: ["reconnect", kind, account].compactMap(\.self).joined(separator: "-"), mark: mark,
      title: String(words: title),
      path: "reconnect/\(kind)", isProblem: true)
  }
}

nonisolated extension [Service] {
  func broken(inMain: Bool) -> [OpenCard] {
    let first = OpenCard(
      id: "first-model", mark: .flame, title: String(words: .Words.cardsFirstModel),
      path: "reconnect/model")
    let shown = filter { inMain || $0.isModel }

    return (contains(where: \.isModel) ? [] : [first]) + shown.compactMap(\.broken)
  }
}
