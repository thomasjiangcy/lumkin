import Observation
import WebKit

@Observable final class NookPage {
  let id: String
  let address: URL
  let session: Session?
  private(set) var isReady = false
  private(set) var hasFailed = false
  private(set) var hasLeft = false

  private(set) var web = WebPage()
  @ObservationIgnored private let kept: WKWebsiteDataStore

  init(
    _ id: String, at address: URL, as session: Session? = nil,
    kept: WKWebsiteDataStore = .nonPersistent()
  ) {
    self.id = id
    self.address = address
    self.session = session
    self.kept = kept
    web = makePage()
  }

  var isInside: Bool { !web.backForwardList.backList.isEmpty }

  func open() async {
    hasFailed = false
    if let session, let cookie = LumkinServer(address: session.address).cookie(of: session) {
      await kept.httpCookieStore.setCookie(cookie)
    }

    while !Task.isCancelled {
      do {
        if !isReady {
          web = makePage()
          for try await _ in web.load(inApp) {}
          _ = try await web.callJavaScript(
            """
            while (!document.querySelector("main:not([aria-busy=true])")) {
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            """)
          isReady = true
        }
        for try await _ in web.navigations {}
        return
      } catch WebPage.NavigationError.webContentProcessTerminated {
        isReady = false
      } catch {
        hasFailed = !isReady
        return
      }
    }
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
  ) async -> WKNavigationActionPolicy {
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
  ) async -> WKNavigationResponsePolicy {
    (response.response as? HTTPURLResponse)?.statusCode == 200 ? .allow : .cancel
  }
}
