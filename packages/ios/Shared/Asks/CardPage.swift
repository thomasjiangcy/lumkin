import Observation
import WebKit

@Observable final class CardPage: Identifiable {
  static let unknownHeight: CGFloat = 220

  let card: OpenCard
  let address: URL
  let server: LumkinServer?
  let file = CardFile()
  private(set) var height = unknownHeight
  private(set) var isReady = false
  private(set) var hasFailed = false
  private(set) var canShow = false
  private(set) var isDone = false
  var link: CardLink?
  private(set) var timesFollowed = 0

  @ObservationIgnored private(set) lazy var web = makePage()
  @ObservationIgnored private let controller = WKUserContentController()
  @ObservationIgnored private let kept: WKWebsiteDataStore

  init(
    _ card: OpenCard, at address: URL, on server: LumkinServer? = nil,
    kept: WKWebsiteDataStore = .nonPersistent()
  ) {
    self.card = card
    self.address = address
    self.server = server
    self.kept = kept
  }

  var id: String { card.id }

  var live: LivePage? {
    guard case .live(let address) = link else { return nil }

    return LivePage(at: address, kept: kept)
  }

  var staysUntilDone: Bool { card.closesItself && isReady }

  func open(text: CGFloat) async {
    hasFailed = false
    controller.removeAllUserScripts()
    controller.addUserScript(
      WKUserScript(
        source: "document.documentElement.style.fontSize = '\(text)px'",
        injectionTime: .atDocumentStart, forMainFrameOnly: true))
    controller.addUserScript(
      WKUserScript(source: Self.measuring, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    if Self.finishesSignIns {
      controller.addUserScript(
        WKUserScript(
          source: "document.documentElement.dataset.finishesSignIns = ''",
          injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    if let cookie = server?.cookie {
      await kept.httpCookieStore.setCookie(cookie)
    }

    while !Task.isCancelled {
      do {
        if !isReady { for try await _ in web.load(inApp) {} }
        for try await _ in web.navigations {}
        return
      } catch WebPage.NavigationError.webContentProcessTerminated {
        isReady = false
      } catch {
        hasFailed = !isReady
        canShow = true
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

  func finish() { isDone = true }

  func showAnyway() { canShow = true }

  func startAgain() { web.reload() }

  func leaveSignInToYou() async {
    _ = try? await web.callJavaScript("delete document.documentElement.dataset.finishesSignIns")
  }

  private func follow(_ link: CardLink) {
    if case .elsewhere = link {} else if link == self.link { return }

    self.link = link
    timesFollowed += 1
  }

  private func fit(_ shown: CGFloat) {
    guard shown > 0 else { return }

    height = shown
    isReady = true
    canShow = true
  }

  private static let measuring = """
    const tell = () => {
      const card = document.querySelector(".in-app > *:not([hidden])");
      webkit.messageHandlers.height.postMessage(card ? card.parentElement.scrollHeight : 0);
    };
    let isPainted = false;
    const measure = () => {
      if (document.hidden || isPainted) return tell();
      requestAnimationFrame(() => requestAnimationFrame(() => { isPainted = true; tell(); }));
    };
    new ResizeObserver(measure).observe(document.body);
    new MutationObserver(() => webkit.messageHandlers.done.postMessage(true))
      .observe(document.body, { subtree: true, attributeFilter: ["data-done"] });
    """

  private var inApp: URL {
    var page = URLComponents(url: address, resolvingAgainstBaseURL: true)
    page?.fragment = "app"
    return page?.url ?? address
  }

  private func makePage() -> WebPage {
    var configuration = WebPage.Configuration()

    controller.add(
      Told { [weak self] in if let height = $0 as? Double { self?.fit(height) } }, name: "height")
    controller.add(Told { [weak self] _ in self?.finish() }, name: "done")
    configuration.userContentController = controller
    configuration.websiteDataStore = kept
    return WebPage(
      configuration: configuration,
      navigationDecider: CardLinks(page: inApp, lumkin: server?.address) { [weak self] in
        self?.follow($0)
      }, dialogPresenter: file)
  }
}

private final class Told: NSObject, WKScriptMessageHandler {
  private let tell: (Any) -> Void

  init(tell: @escaping (Any) -> Void) { self.tell = tell }

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    tell(message.body)
  }
}
