import AuthenticationServices
import SwiftUI
import WebKit

nonisolated enum CardLink: Equatable {
  case google(ask: String?)
  case parallel
  case elsewhere(URL)

  init?(_ link: URL, on lumkin: ServerAddress?) {
    if ServerAddress(link.absoluteString) == lumkin {
      switch link.path() {
      case "/connections/google/start": self = .google(ask: link.ask)
      case "/connections/parallel/start": self = .parallel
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
  fileprivate var ask: String? {
    URLComponents(url: self, resolvingAgainstBaseURL: false)?.queryItems?
      .first { $0.name == "ask" }?.value
  }
}

struct CardLinks: WebPage.NavigationDeciding {
  let page: URL
  let lumkin: ServerAddress?
  let follow: (CardLink) -> Void

  func decidePolicy(
    for action: WebPage.NavigationAction, preferences: inout WebPage.NavigationPreferences
  ) async -> WKNavigationActionPolicy {
    guard let link = action.request.url else { return .cancel }
    if action.target != nil, link == page { return .allow }

    if let link = CardLink(link, on: lumkin) { follow(link) }
    return .cancel
  }

  func decidePolicy(
    for response: WebPage.NavigationResponse
  ) async -> WKNavigationResponsePolicy {
    (response.response as? HTTPURLResponse)?.statusCode == 200 ? .allow : .cancel
  }
}

struct FollowsLinks: ViewModifier {
  let page: CardPage

  @Environment(\.openURL) private var openURL
  @Environment(\.webAuthenticationSession) private var signIn
  @State private var didNotSignIn = false

  func body(content: Content) -> some View {
    content
      .task(id: page.link) {
        guard let link = page.link else { return }

        do {
          try await follow(link)
        } catch ASWebAuthenticationSessionError.canceledLogin {
        } catch {
          didNotSignIn = !Task.isCancelled
        }
        if !Task.isCancelled { page.link = nil }
      }
      .alert("That sign-in didn't finish", isPresented: $didNotSignIn) {
      } message: {
        Text("Try again in a moment.")
      }
  }

  private func follow(_ link: CardLink) async throws {
    if case .elsewhere(let url) = link { openURL(url) }
    guard let session = page.session else { return }
    let lumkin = LumkinServer(address: session.address)

    switch link {
    case .elsewhere: break
    case .google(let ask):
      let start = try await lumkin.startSignIn(
        at: "connections/google/start", for: ask, as: session)
      try await lumkin.finishGoogleSignIn(with: show(start), as: session)
    case .parallel:
      _ = try await show(
        lumkin.startSignIn(at: "connections/parallel/start", as: session))
    }
  }

  private func show(_ page: URL) async throws -> URL {
    try await signIn.authenticate(
      using: page, callback: .customScheme("lumkin"), additionalHeaderFields: [:])
  }
}
