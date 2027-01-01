import AuthenticationServices
import SwiftUI
import WebKit

nonisolated enum CardLink: Equatable {
  case google([URLQueryItem])
  case parallel
  case live(URL)
  case elsewhere(URL)

  init?(_ link: URL, on lumkin: ServerAddress?) {
    if ServerAddress(link.absoluteString) == lumkin {
      switch link.path() {
      case "/connections/google/start": self = .google(link.query)
      case "/connections/parallel/start": self = .parallel
      case let path where path.hasPrefix("/live/"): self = .live(link)
      default: return nil
      }
    } else if link.scheme == "https" {
      self = .elsewhere(link)
    } else {
      return nil
    }
  }
}

nonisolated extension URL {
  fileprivate var query: [URLQueryItem] {
    URLComponents(url: self, resolvingAgainstBaseURL: false)?.queryItems ?? []
  }
}

struct CardLinks: WebPage.NavigationDeciding {
  let page: URL
  let lumkin: ServerAddress?
  let follow: (CardLink) -> Void

  func decidePolicy(
    for action: WebPage.NavigationAction, preferences: inout WebPage.NavigationPreferences
  ) -> WKNavigationActionPolicy {
    guard let link = action.request.url else { return .cancel }
    if action.target != nil, link == page { return .allow }

    if let link = CardLink(link, on: lumkin) { follow(link) }
    return .cancel
  }

  func decidePolicy(
    for response: WebPage.NavigationResponse
  ) -> WKNavigationResponsePolicy {
    (response.response as? HTTPURLResponse)?.statusCode == 200 ? .allow : .cancel
  }
}

typealias OpensElsewhere = (CardPage, URL, OpenURLAction) async throws -> Void

struct FollowsLinks: ViewModifier {
  let page: CardPage

  @Environment(\.openURL) private var openURL
  @Environment(\.webAuthenticationSession) private var signIn
  @State private var didNotSignIn = false

  func body(content: Content) -> some View {
    content
      .task(id: page.timesFollowed) {
        guard let link = page.link, page.live == nil else { return }

        do {
          try await follow(link)
        } catch ASWebAuthenticationSessionError.canceledLogin {
        } catch {
          didNotSignIn = !Task.isCancelled
        }
        if !Task.isCancelled { page.link = nil }
      }
      .alert(.Words.cardsSignInUnfinished, isPresented: $didNotSignIn) {
      } message: {
        Text(.Words.cardsTryAgainSoon)
      }
  }

  private func follow(_ link: CardLink) async throws {
    if case .elsewhere(let url) = link { try await CardPage.openElsewhere(page, url, openURL) }
    guard let server = page.server else { return }

    switch link {
    case .elsewhere, .live: break
    case .google(let query):
      let start = try await server.startSignIn(at: "connections/google/start", with: query)
      try await server.finishGoogleSignIn(with: show(start))
    case .parallel:
      _ = try await show(server.startSignIn(at: "connections/parallel/start"))
    }
  }

  private func show(_ page: URL) async throws -> URL {
    try await signIn.authenticate(
      using: page, callback: .customScheme("lumkin"), additionalHeaderFields: [:])
  }
}
