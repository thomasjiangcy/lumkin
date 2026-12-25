import SwiftUI

@main
struct WorkbenchApp: App {
  init() {
    loadFonts()
  }

  var body: some Scene {
    WindowGroup {
      if UserDefaults.standard.bool(forKey: "pictures") {
        Color.clear.task { await takePictures() }
      } else {
        Workbench().followsLanguage()
      }
    }
  }
}

#Preview {
  Workbench()
}
