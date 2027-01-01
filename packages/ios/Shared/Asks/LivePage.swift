import Observation
import WebKit

@Observable final class LivePage: Identifiable {
  let address: URL
  private(set) var isReady = false
  private(set) var hasFailed = false
  private(set) var isLeft = false

  @ObservationIgnored private(set) lazy var web = makePage()
  @ObservationIgnored private let kept: WKWebsiteDataStore

  init(at address: URL, kept: WKWebsiteDataStore) {
    self.address = address
    self.kept = kept
  }

  func open() async {
    hasFailed = false
    do {
      for try await event in web.load(address) where event == .finished { isReady = true }
      for try await _ in web.navigations {}
    } catch {
      hasFailed = !Task.isCancelled
      isReady = false
    }
  }

  private func makePage() -> WebPage {
    var configuration = WebPage.Configuration()

    configuration.websiteDataStore = kept
    return WebPage(
      configuration: configuration,
      navigationDecider: StaysOnPage(page: address) { [weak self] in self?.isLeft = true })
  }
}

private struct StaysOnPage: WebPage.NavigationDeciding {
  let page: URL
  let leave: () -> Void

  func decidePolicy(
    for action: WebPage.NavigationAction, preferences: inout WebPage.NavigationPreferences
  ) -> WKNavigationActionPolicy {
    if action.target != nil, action.request.url == page { return .allow }

    leave()
    return .cancel
  }

  func decidePolicy(
    for response: WebPage.NavigationResponse
  ) -> WKNavigationResponsePolicy {
    (response.response as? HTTPURLResponse)?.statusCode == 200 ? .allow : .cancel
  }
}
