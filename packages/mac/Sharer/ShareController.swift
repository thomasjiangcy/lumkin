import AppKit

final class ShareController: NSViewController {
  override func loadView() { view = NSView() }

  override func beginRequest(with context: NSExtensionContext) {
    super.beginRequest(with: context)

    Task {
      do {
        try await handOver(context.inputItems.compactMap { $0 as? NSExtensionItem })
        context.completeRequest(returningItems: nil)
      } catch {
        context.cancelRequest(withError: error)
      }
    }
  }

  private func handOver(_ items: [NSExtensionItem]) async throws {
    guard let folder = HandoverFolder.own, let link = AppLink.toShared else {
      throw CocoaError(.fileNoSuchFile)
    }
    let app = Bundle.main.bundleURL.appending(path: "../../..").standardizedFileURL

    try await HandoverFolder.leave(Shared(items), in: folder)
    _ = try await NSWorkspace.shared.open(
      [link], withApplicationAt: app, configuration: .init())
  }
}
