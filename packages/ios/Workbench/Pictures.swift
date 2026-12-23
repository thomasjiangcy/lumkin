import SwiftUI

private struct Look {
  let name: String
  let style: UIUserInterfaceStyle
  let size: DynamicTypeSize
}

private let looks = [
  Look(name: "light", style: .light, size: .large),
  Look(name: "dark", style: .dark, size: .large),
  Look(name: "large-text", style: .light, size: .accessibility3),
]

func takePictures() async {
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }

  guard let scene = scenes.first else { fatalError("There's no window to draw in") }
  let window = UIWindow(windowScene: scene)
  window.makeKeyAndVisible()

  do {
    for shown in cases {
      for look in looks {
        window.overrideUserInterfaceStyle = look.style
        window.rootViewController = UIHostingController(
          rootView: shown.screen.dynamicTypeSize(look.size))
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
