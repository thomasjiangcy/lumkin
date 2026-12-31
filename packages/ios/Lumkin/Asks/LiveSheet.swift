import Observation
import SwiftUI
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

struct LiveSheet: View {
  let page: LivePage

  @Environment(\.dismiss) private var dismiss
  @State private var attempt = 0

  var body: some View {
    ZStack {
      WebView(page.web)
        .webViewContentBackground(.hidden)
        .webViewBackForwardNavigationGestures(.disabled)
        .webViewLinkPreviews(.disabled)
        .ignoresSafeArea(.keyboard)
        .opacity(page.isReady ? 1 : 0)
      if page.hasFailed {
        VStack(spacing: .space16) {
          Text(.Words.cardsNotOpened).font(.lumkinSmall).foregroundStyle(.danger)
          Button(.Words.buttonsTryAgain) { attempt += 1 }.buttonStyle(.lumkin(.primary))
        }
      }
    }
    .overlay(alignment: .topTrailing) {
      if !page.isReady { CloseButton { dismiss() }.padding(.space16) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      VStack(spacing: 0) {
        Rectangle().fill(.bg)
        Rectangle().fill(page.isReady ? .surface : .bg)
      }
      .ignoresSafeArea()
    }
    .animation(.change, value: page.isReady)
    .tint(.ink)
    .task(id: attempt) { await page.open() }
    .onChange(of: page.isLeft) { dismiss() }
  }
}
