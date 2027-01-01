import SwiftUI

@main
struct WorkbenchApp: App {
  @NSApplicationDelegateAdaptor private var photographer: Photographer
  @AppStorage("case") private var opened: String?

  init() {
    Scrollbars.hideUnlessScrolling()
    loadFonts()
  }

  var body: some Scene {
    WindowGroup {
      NavigationSplitView {
        List(cases, selection: $opened) { Text(verbatim: $0.id) }
      } detail: {
        cases.first { $0.id == opened }?.screen.id(opened)
      }
      .followsLanguage()
    }
    .defaultLaunchBehavior(Photographer.folder == nil ? .automatic : .suppressed)
  }
}

final class Photographer: NSObject, NSApplicationDelegate {
  static var folder: URL? {
    UserDefaults.standard.string(forKey: "pictures").map { URL(filePath: $0) }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    if let folder = Self.folder { Task { await takePictures(in: folder) } }
  }
}
