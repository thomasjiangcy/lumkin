import SwiftUI

@main
struct WorkbenchApp: App {
  @AppStorage("case") private var opened: String?

  init() {
    loadFonts()
  }

  var body: some Scene {
    WindowGroup {
      if let folder = UserDefaults.standard.string(forKey: "pictures") {
        Color.clear.task { await takePictures(in: URL(filePath: folder)) }
      } else {
        NavigationSplitView {
          List(cases, selection: $opened) { Text(verbatim: $0.id) }
        } detail: {
          cases.first { $0.id == opened }?.screen.id(opened)
        }
        .followsLanguage()
      }
    }
  }
}
