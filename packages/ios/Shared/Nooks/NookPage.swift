import Observation
import WebKit

@Observable final class NookPage {
  let id: String
  let address: URL
  let server: LumkinServer?
  private(set) var isReady = false
  private(set) var hasFailed = false
  private(set) var hasLeft = false

  private(set) var web = WebPage()
  @ObservationIgnored private let kept: WKWebsiteDataStore

  init(
    _ id: String, at address: URL, on server: LumkinServer? = nil,
    kept: WKWebsiteDataStore = .nonPersistent()
  ) {
    self.id = id
    self.address = address
    self.server = server
    self.kept = kept
    web = makePage()
  }

  var isInside: Bool { !web.backForwardList.backList.isEmpty }

  func isShowing(_ inside: String) -> Bool {
    guard let url = web.url, let lumkin = ServerAddress(address.absoluteString),
      case .nook(_, _, inside) = NookPlace(url, on: lumkin)
    else { return false }

    return true
  }

  func open() async {
    hasFailed = false
    if let cookie = server?.cookie {
      await kept.httpCookieStore.setCookie(cookie)
    }

    while !Task.isCancelled {
      do {
        if !isReady {
          web = makePage()
          for try await _ in web.load(inApp) {}
          while try await !isShowing() { try await Task.sleep(for: .milliseconds(50)) }
          isReady = true
        }
        for try await _ in web.navigations {}
        return
      } catch WebPage.NavigationError.webContentProcessTerminated {
        isReady = false
      } catch {
        hasFailed = !isReady && !Task.isCancelled
        return
      }
    }
  }

  private func isShowing() async throws -> Bool {
    try Task.checkCancellation()
    return try await web.callJavaScript(
      "return document.querySelector('main:not([aria-busy=true])') !== null") as? Bool == true
  }

  func back() {
    Task { _ = try? await web.callJavaScript("history.back()") }
  }

  private var inApp: URL {
    var page = URLComponents(url: address, resolvingAgainstBaseURL: true)
    page?.fragment = "app"
    return page?.url ?? address
  }

  private func makePage() -> WebPage {
    var configuration = WebPage.Configuration()

    configuration.websiteDataStore = kept
    return WebPage(
      configuration: configuration,
      navigationDecider: StaysInNook(address: address, id: id) { [weak self] in
        self?.hasLeft = true
      })
  }
}

private struct StaysInNook: WebPage.NavigationDeciding {
  let address: URL
  let id: String
  let leave: () -> Void

  func decidePolicy(
    for action: WebPage.NavigationAction, preferences: inout WebPage.NavigationPreferences
  ) -> WKNavigationActionPolicy {
    guard let link = action.request.url, let frame = action.target,
      let lumkin = ServerAddress(address.absoluteString),
      ServerAddress(link.absoluteString) == lumkin
    else { return .cancel }

    if frame.isMainFrame {
      if case .nook(id, _, _) = NookPlace(link, on: lumkin), link.fragment() == "app" {
        return .allow
      }
      if link.path() == "/" { leave() }
      return .cancel
    }
    return link.path().hasPrefix("/api/nooks/\(id)/") ? .allow : .cancel
  }

  func decidePolicy(
    for response: WebPage.NavigationResponse
  ) -> WKNavigationResponsePolicy {
    (response.response as? HTTPURLResponse)?.statusCode == 200 ? .allow : .cancel
  }
}
