import SwiftUI

private struct Look {
  let name: String
  var style = UIUserInterfaceStyle.light
  var text = DynamicTypeSize.large
  var width: CGFloat = 402
  var height: CGFloat = 874
  var clockBeside: CGFloat = 0
}

private let looks = [
  Look(name: "light"),
  Look(name: "dark", style: .dark),
  Look(name: "large-text", text: .accessibility3),
  Look(name: "duo-closed", width: 466, height: 678, clockBeside: 84),
  Look(name: "duo-open", width: 951, height: 669, clockBeside: 84),
  Look(name: "ipad", width: 834, height: 1210),
  Look(name: "ipad-wide", width: 1210, height: 834),
]

func takePictures() async {
  let shelf = FileShelf(source: .bundled)
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }

  guard let scene = scenes.first else { fatalError("There's no window to draw in") }
  let window = UIWindow(windowScene: scene)
  window.makeKeyAndVisible()
  UIView.setAnimationsEnabled(false)

  do {
    let wanted = UserDefaults.standard.string(forKey: "only") ?? ""
    for shown in cases where shown.id.hasPrefix(wanted) {
      for look in looks {
        window.rootViewController = nil
        KeptAppearance.follow(nil)
        window.overrideUserInterfaceStyle = look.style
        window.frame = CGRect(x: 0, y: 0, width: look.width, height: look.height)
        let screen = UIHostingController(
          rootView: shown.screen.dynamicTypeSize(look.text).environment(shelf))
        screen.additionalSafeAreaInsets.right = look.clockBeside
        window.rootViewController = screen
        try await Task.sleep(for: .milliseconds(200))

        let picture = UIGraphicsImageRenderer(bounds: window.bounds).pngData { _ in
          window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let file = URL.documentsDirectory.appending(path: "\(shown.id)/\(look.name).png")
        try FileManager.default.createDirectory(
          at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try picture.write(to: file)
      }
    }
  } catch {
    fatalError("Couldn't save the pictures: \(error)")
  }
  exit(0)
}
