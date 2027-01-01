import Foundation

nonisolated struct Device: Decodable, Equatable {
  private typealias Words = LocalizedStringResource.Words

  let app: String
  let system: String

  var name: String {
    let app =
      app == "lumkin"
      ? String(words: Words.devicesApp)
      : browsers[app] ?? String(words: Words.devicesBrowser)

    return systems[system].map { String(words: Words.devicesOn(app: app, system: $0)) } ?? app
  }
}

nonisolated private let browsers = [
  "safari": "Safari", "chrome": "Chrome", "edge": "Edge", "firefox": "Firefox",
]

nonisolated private let systems = [
  "mac": "Mac", "windows": "Windows", "linux": "Linux", "chromeos": "ChromeOS",
  "iphone": "iPhone", "ipad": "iPad", "android": "Android",
]
