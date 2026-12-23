import Observation
import WebKit

@Observable final class CardPage: Identifiable {
  static let unknownHeight: CGFloat = 220

  let card: OpenCard
  let address: URL
  let session: Session?
  private(set) var height = unknownHeight
  private(set) var isReady = false
  private(set) var hasFailed = false
  var link: CardLink?

  @ObservationIgnored private(set) lazy var web = makePage()
  @ObservationIgnored private let controller = WKUserContentController()
  @ObservationIgnored private let kept: WKWebsiteDataStore

  init(
    _ card: OpenCard, at address: URL, as session: Session? = nil,
    kept: WKWebsiteDataStore = .nonPersistent()
  ) {
    self.card = card
    self.address = address
    self.session = session
    self.kept = kept
  }

  var id: String { card.id }

  func open(text: CGFloat) async {
    hasFailed = false
    controller.removeAllUserScripts()
    controller.addUserScript(
      WKUserScript(
        source: "document.documentElement.style.fontSize = '\(text)px'",
        injectionTime: .atDocumentStart, forMainFrameOnly: true))
    controller.addUserScript(
      WKUserScript(source: Self.measuring, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    if let session, let cookie = LumkinServer(address: session.address).cookie(of: session) {
      await kept.httpCookieStore.setCookie(cookie)
    }

    while !Task.isCancelled {
      do {
        for try await _ in web.load(inApp) {}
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

  func grow(to text: CGFloat) {
    Task {
      _ = try? await web.callJavaScript(
        "document.documentElement.style.fontSize = size", arguments: ["size": "\(text)px"])
    }
  }

  private func fit(_ shown: CGFloat) {
    guard shown > 0 else { return }

    height = shown
    isReady = true
  }

  private static let measuring = """
    const tell = () => {
      const card = document.querySelector(".in-app > *:not([hidden])");
      webkit.messageHandlers.height.postMessage(card ? card.parentElement.scrollHeight : 0);
    };
    const painted = () => requestAnimationFrame(() => requestAnimationFrame(tell));
    new ResizeObserver(painted).observe(document.body);
    """

  private var inApp: URL {
    var page = URLComponents(url: address, resolvingAgainstBaseURL: true)
    page?.fragment = "app"
    return page?.url ?? address
  }

  private func makePage() -> WebPage {
    var configuration = WebPage.Configuration()

    controller.add(Heights { [weak self] in self?.fit($0) }, name: "height")
    configuration.userContentController = controller
    configuration.websiteDataStore = kept
    return WebPage(
      configuration: configuration,
      navigationDecider: CardLinks(page: inApp, lumkin: session?.address) { [weak self] in
        self?.link = $0
      })
  }
}

private final class Heights: NSObject, WKScriptMessageHandler {
  private let tell: (CGFloat) -> Void

  init(tell: @escaping (CGFloat) -> Void) { self.tell = tell }

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    if let height = message.body as? Double { tell(height) }
  }
}
