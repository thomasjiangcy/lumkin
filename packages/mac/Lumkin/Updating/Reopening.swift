import AppKit

struct Reopening: Codable, Equatable {
  let version: String
  let hasWindow: Bool
  let behind: Int?
  let thread: String?

  private static let key = "reopening"

  static func here(on thread: String?) -> Reopening {
    Reopening(
      version: Version.written, hasWindow: NSApp.mainScreen?.isVisible == true,
      behind: NSApp.isActive ? nil : windowInFront, thread: thread)
  }

  static func take(as version: String, from store: UserDefaults = .standard) -> Reopening? {
    defer { store.removeObject(forKey: key) }

    return store.data(forKey: key).flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
      .flatMap { $0.version == version ? nil : $0 }
  }

  func keep(in store: UserDefaults = .standard) {
    store.set(try? JSONEncoder().encode(self), forKey: Self.key)
  }

  func holdBack() {
    if behind != nil { NSApp.setActivationPolicy(.prohibited) }
  }

  func stayBehind() async {
    guard let behind else { return }

    try? await Task.sleep(for: .seconds(1))
    NSApp.setActivationPolicy(.regular)
    if hasWindow, behind != 0 { NSApp.mainScreen?.order(.below, relativeTo: behind) }
  }

  private static var windowInFront: Int {
    let shown = (NSWindow.windowNumbers(options: .allApplications) ?? []).map(\.intValue)
    let place = NSApp.mainScreen.flatMap { shown.firstIndex(of: $0.windowNumber) } ?? 0

    return place > 0 ? shown[place - 1] : 0
  }
}

extension NSApplication {
  var mainScreen: NSWindow? { windows.first { $0.identifier?.rawValue == "main" } }
}
