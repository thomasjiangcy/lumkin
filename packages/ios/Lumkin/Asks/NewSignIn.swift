import Foundation

nonisolated struct NewSignIn: Decodable, Identifiable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  struct Device: Decodable, Equatable {
    let app: String
    let system: String

    var name: String {
      let app =
        app == "lumkin"
        ? String(localized: Words.devicesApp)
        : browsers[app] ?? String(localized: Words.devicesBrowser)

      return systems[system].map { String(localized: Words.devicesOn(app: app, system: $0)) } ?? app
    }

    var mark: OpenCard.Mark {
      switch system {
      case "iphone", "android": .smartphone
      case "ipad": .tablet
      default: .laptop
      }
    }
  }

  enum Answer {
    case mine, notMine
  }

  let id: String
  let device: Device
  let signedInAt: Date
  var unconfirmed = true

  var card: OpenCard {
    OpenCard(
      id: id, mark: device.mark, title: String(localized: Words.newSignInTitle(device: device.name))
    )
  }

  func question(on clock: Clock = Clock()) -> String {
    String(
      localized: Words.newSignInWhen(
        day: clock.label(for: signedInAt), time: clock.time(signedInAt)))
  }
}

nonisolated private let browsers = [
  "safari": "Safari", "chrome": "Chrome", "edge": "Edge", "firefox": "Firefox",
]

nonisolated private let systems = [
  "mac": "Mac", "windows": "Windows", "linux": "Linux", "chromeos": "ChromeOS",
  "iphone": "iPhone", "ipad": "iPad", "android": "Android",
]
