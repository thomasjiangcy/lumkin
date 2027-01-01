import AppKit
import Testing

@testable import Lumkin

@Suite(.timeLimit(.minutes(1))) struct ClosingTests {
  private var window: NSWindow? {
    NSApp.windows.first { $0.identifier?.rawValue == "main" && $0.isVisible }
  }

  @Test func staysOpenWithoutItsWindowAndShowsItAgain() async throws {
    try await until("The window shows") { window != nil }
    let other = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 100, height: 100), styleMask: [.titled],
      backing: .buffered, defer: false)
    other.isReleasedWhenClosed = false
    other.orderBack(nil)
    defer { other.close() }
    window?.close()
    try await until("The window is closed") { window == nil }

    let delegate = try #require(NSApp.delegate)
    #expect(delegate.applicationShouldTerminateAfterLastWindowClosed?(NSApp) == false)
    let quietly = NSWorkspace.OpenConfiguration()
    quietly.activates = false
    let opened = try await NSWorkspace.shared.openApplication(
      at: Bundle.main.bundleURL, configuration: quietly)
    #expect(opened.processIdentifier == ProcessInfo.processInfo.processIdentifier)
    try await until("The window shows again") { window != nil }
  }
}
