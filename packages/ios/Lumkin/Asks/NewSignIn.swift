import Foundation

nonisolated struct NewSignIn: Decodable, Identifiable, Equatable {
  struct Device: Decodable, Equatable {
    let app: String
    let system: String

    var name: String {
      let app = apps[app] ?? "Browser"
      return systems[system].map { "\(app) on \($0)" } ?? app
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
    OpenCard(id: id, mark: device.mark, title: "New sign-in: \(device.name)")
  }

  func question(on clock: Clock = Clock()) -> String {
    "\(clock.label(for: signedInAt)) at \(clock.time(signedInAt)). Was it you?"
  }
}

nonisolated private let apps = [
  "lumkin": "Lumkin app", "safari": "Safari", "chrome": "Chrome", "edge": "Edge",
  "firefox": "Firefox",
]

nonisolated private let systems = [
  "mac": "Mac", "windows": "Windows", "linux": "Linux", "chromeos": "ChromeOS",
  "iphone": "iPhone", "ipad": "iPad", "android": "Android",
]
