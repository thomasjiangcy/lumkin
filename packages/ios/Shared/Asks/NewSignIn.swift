import Foundation

nonisolated struct NewSignIn: Decodable, Identifiable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  enum Answer {
    case mine, notMine
  }

  let id: String
  let device: Device
  let signedInAt: Date
  var unconfirmed = true

  var card: OpenCard {
    OpenCard(
      id: id, mark: device.mark, title: String(words: Words.newSignInTitle(device: device.name))
    )
  }

  func question(on clock: Clock = Clock()) -> String {
    String(
      words: Words.newSignInWhen(
        day: clock.label(for: signedInAt), time: clock.time(signedInAt)))
  }
}

nonisolated extension Device {
  fileprivate var mark: OpenCard.Mark {
    switch system {
    case "iphone", "android": .smartphone
    case "ipad": .tablet
    default: .laptop
    }
  }
}
