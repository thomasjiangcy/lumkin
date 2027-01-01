import ScreenCaptureKit
import SwiftUI
import WebKit

private struct Look {
  let name: String
  var appearance = NSAppearance.Name.aqua
  var language = "en"
  var size = CGSize(width: 1120, height: 780)
}

private let looks = [
  Look(name: "light"),
  Look(name: "dark", appearance: .darkAqua),
  Look(name: "chinese", language: "zh-Hans"),
  Look(name: "small", size: CGSize(width: 480, height: 440)),
]

private struct NoPicture: Error {}

private final class FrontWindow: NSWindow {
  override var isKeyWindow: Bool { true }
  override var isMainWindow: Bool { true }
}

func takePictures(in folder: URL) async {
  do {
    let wanted = UserDefaults.standard.string(forKey: "only") ?? ""
    for shown in cases where shown.id.hasPrefix(wanted) {
      for look in looks {
        Language.follow(look.language)
        KeptAppearance.follow(nil)
        let file = folder.appending(path: "\(shown.id)/\(look.name).png")
        try FileManager.default.createDirectory(
          at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try await picture(of: shown, look).write(to: file)
      }
    }
  } catch {
    fatalError("Couldn't save the pictures: \(error)")
  }
  Language.follow(nil)
  exit(0)
}

private func picture(of shown: Case, _ look: Look) async throws -> Data {
  let screen = NSHostingController(rootView: shown.screen.followsLanguage())
  screen.sceneBridgingOptions = .all
  let window = FrontWindow(contentViewController: screen)
  window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
  window.titleVisibility = .hidden
  window.titlebarAppearsTransparent = true
  window.isReleasedWhenClosed = false
  window.appearance = NSAppearance(named: look.appearance)
  window.setContentSize(look.size)
  window.orderFrontRegardless()
  defer { window.close() }
  try await Task.sleep(for: .milliseconds(shown.settles))
  if window.contentView?.showsAPage == true {
    try await Task.sleep(for: .milliseconds(1200))
  }

  let taken = try await onScreen(CGWindowID(window.windowNumber))
  let filter = SCContentFilter(desktopIndependentWindow: taken)
  let settings = SCStreamConfiguration()
  let scale = CGFloat(filter.pointPixelScale)
  settings.width = Int(filter.contentRect.width * scale)
  settings.height = Int(filter.contentRect.height * scale)
  settings.ignoreShadowsSingleWindow = true
  settings.showsCursor = false

  let image = try await SCScreenshotManager.captureImage(
    contentFilter: filter, configuration: settings)
  guard
    let picture = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
  else { throw NoPicture() }
  return picture
}

private func onScreen(_ id: CGWindowID) async throws -> SCWindow {
  for _ in 0..<50 {
    let windows = try await SCShareableContent.currentProcess.windows
    if let window = windows.first(where: { $0.windowID == id && $0.isOnScreen }) { return window }

    try await Task.sleep(for: .milliseconds(100))
  }
  throw NoPicture()
}

extension NSView {
  fileprivate var showsAPage: Bool { self is WKWebView || subviews.contains(where: \.showsAPage) }
}
