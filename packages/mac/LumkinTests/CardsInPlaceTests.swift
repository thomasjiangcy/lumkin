import AppKit
import Network
import SwiftUI
import Testing
import WebKit

@testable import Lumkin

private let model = OpenCard(id: "model", mark: .flame, title: "Connect a model to think with")
private let google = OpenCard(id: "google", mark: .google, title: "Connect Google")

@Observable private final class Chat {
  var items: [ThreadItem] = []
  var isClosed = false
  var broken: [OpenCard] = []
  var cards: [OpenCard] = []
  let shown = ShownCards()
  var page = Writing(draft: .constant("")).page
}

private struct Chatting: View {
  let chat: Chat

  @State private var draft = ""

  var body: some View {
    ReadingWindow(
      main: Conversation(
        items: chat.items,
        writing: Writing(
          draft: $draft, isClosed: chat.isClosed, broken: chat.broken, cards: chat.cards,
          shown: chat.shown, page: chat.page)),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      open: { _ in }, close: {}
    )
    .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
  }
}

@Observable private final class Closing {
  var times = 0
  @ObservationIgnored var moves: [Bool] = []
}

private struct ClosingButton: View {
  let closing: Closing

  var body: some View {
    CloseButton { closing.times += 1 }
      .background { NoticesMoves(closing: closing, times: closing.times) }
      .frame(width: 100, height: 100)
  }
}

private struct NoticesMoves: NSViewRepresentable {
  let closing: Closing
  let times: Int

  func makeNSView(context: Context) -> NSView { NSView() }

  func updateNSView(_ view: NSView, context: Context) {
    if times > closing.moves.count { closing.moves.append(!context.transaction.disablesAnimations) }
  }
}

private func key(_ typed: String, _ code: UInt16, in window: NSWindow) throws -> NSEvent {
  try #require(
    NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
      windowNumber: window.windowNumber, context: nil, characters: typed,
      charactersIgnoringModifiers: typed, isARepeat: false, keyCode: code))
}

private func withARealCard(
  _ use: (OpenCard, @escaping (OpenCard) -> CardPage) async throws -> Void
) async throws {
  let server = try await RealLumkin.connected()

  try await following(on: server) { lumkin in
    let main = lumkin.threads.main

    try await RealLumkin.say("Connect my calendar.")
    try await until("The card waits") { main.cards.contains { $0.title == google.title } }
    let card = try #require(main.cards.first { $0.title == google.title })
    try await use(card) { CardPage($0, at: server.page(of: $0), on: server) }
    let answered = try Sheet(card, on: server)
    try await until("It has loaded") { answered.page.isReady }
    try await answered.skip(in: main)
  }
}

private func withASilentPage(
  _ use: (@escaping (OpenCard) -> CardPage) async throws -> Void
) async throws {
  let listener = try NWListener(using: .tcp)
  listener.newConnectionHandler = { $0.start(queue: .main) }
  listener.start(queue: .main)
  defer { listener.cancel() }

  try await until("It listens") { (listener.port?.rawValue ?? 0) > 0 }
  let port = try #require(listener.port)
  let address = try #require(URL(string: "http://127.0.0.1:\(port)"))
  try await use { CardPage($0, at: address) }
}

private func scrollbar(of page: CardPage) async throws -> String? {
  try await page.web.callJavaScript(
    "return getComputedStyle(document.documentElement).scrollbarWidth") as? String
}

private func press(
  _ words: String, in page: CardPage
) async throws -> (change: Double, scrollbar: Double) {
  let seen = try await page.web.callJavaScript(
    """
    const button = () => [...document.querySelectorAll("button")]
      .find((each) => (each.textContent + each.ariaLabel).includes(words));
    while (!button()) await new Promise(requestAnimationFrame);
    button().click();
    const heights = [innerHeight], widths = [0];
    const end = performance.now() + 600;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      heights.push(innerHeight);
      widths.push(innerWidth - document.documentElement.clientWidth);
    }
    return [Math.max(...heights) - Math.min(...heights), Math.max(...widths)];
    """, arguments: ["words": words])
  let both = try #require(seen as? [Double])
  return (both[0], both[1])
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct CardsInPlaceTests {
  @Test func asksForAModelInTheMiddleOfANewChat() async throws {
    let chat = Chat()
    (chat.isClosed, chat.broken) = (true, [model])
    let window = try shown(Chatting(chat: chat))

    try await until("It opens by itself") { chat.shown.first?.card == model }
    try await until("It has no row") { window.button(model.title) == nil }
    #expect(!window.isShowingCard)

    (chat.isClosed, chat.broken) = (false, [])
    try await until("The greeting is back") { window.says(Clock().greeting) }
  }

  @Test func opensAboveTheMessageBoxAndClosesWithEscape() async throws {
    let chat = Chat()
    (chat.items, chat.cards) = ([ThreadItem(id: "1", kind: .connected("Hello"))], [google])
    let window = try shown(Chatting(chat: chat))

    try await until("The row is there") { window.canPress(google.title) }
    try window.press(google.title)
    try await until("It opens in its place") {
      window.isShowingCard && window.button(google.title) == nil
    }
    #expect(window.attachedSheet == nil)
    #expect(window.says("Hello"))

    try await until("The message box is ready") { window.all(NSTextView.self).first != nil }
    window.makeFirstResponder(window.all(NSTextView.self).first)
    window.sendEvent(try key("H", 4, in: window))
    window.sendEvent(try key("\u{1b}", 53, in: window))
    try await until("It closes") { window.button(google.title) != nil }
    #expect(window.all(NSTextView.self).first?.string == "H")
  }

  @Test func staysARowUntilItsPageHasLoaded() async throws {
    try await withASilentPage { page in
      let chat = Chat()
      chat.items = [ThreadItem(id: "1", kind: .connected("Hello"))]
      (chat.cards, chat.page) = ([google], page)
      let window = try shown(Chatting(chat: chat))

      try await until("The row is there") { window.canPress(google.title) }
      try window.press(google.title)
      try await until("Its page is loading") { window.all(WKWebView.self).first != nil }
      let opened = try #require(chat.shown.opened)
      #expect(window.canPress(google.title) && !opened.canShow)
      try window.press(google.title)
      #expect(chat.shown.opened === opened)

      try await until("The row is working") {
        window.says(google.title) && window.button(google.title) == nil
      }
      window.sendEvent(try key("\u{1b}", 53, in: window))
      try await until("Escape leaves the row") {
        !chat.shown.isOpen && window.canPress(google.title)
      }

      try window.press(google.title)
      try await until("It opens anyway") {
        window.isShowingCard && window.button(google.title) == nil
      }
      #expect(chat.shown.opened?.isReady == false)
    }
  }

  @Test func marksOnlyTheLoadingRowAsWorking() async throws {
    try await withASilentPage { page in
      let chat = Chat()
      chat.items = [ThreadItem(id: "1", kind: .connected("Hello"))]
      (chat.cards, chat.page) = ([google, model], page)
      let window = try shown(Chatting(chat: chat))

      try await until("The rows are there") { window.canPress(model.title) }
      for (loading, other) in [(google, model), (model, google)] {
        try window.press(loading.title)
        try await until("Its row is working") { !window.canPress(loading.title) }
        #expect(window.canPress(other.title))
      }
    }
  }

  @Test func showsAFewRowsAndScrollsToTheRest() throws {
    let cards = (1...8).map { OpenCard(id: "\($0)", mark: .google, title: "Card \($0)") }
    @MainActor func height(of cards: ArraySlice<OpenCard>) throws -> CGFloat {
      try #require(
        ImageRenderer(content: PinnedCards(cards: Array(cards)) { _ in }.frame(width: 400))
          .nsImage
      ).size.height
    }

    #expect(try height(of: cards.prefix(1)) > 40)
    #expect(try height(of: cards.prefix(2)) > height(of: cards.prefix(1)) * 1.8)
    #expect(try height(of: cards.prefix(6)) < height(of: cards.prefix(1)) * 4)
    #expect(try height(of: cards.prefix(6)) == height(of: cards[...]))
  }

  @Test func movesWhenClickedShutButNotWithEscape() async throws {
    let closing = Closing()
    let window = try shown(ClosingButton(closing: closing))

    try await until("The button is there") { window.button("Close") != nil }
    try window.press("Close")
    try await until("A click closes it") { closing.moves == [true] }
    window.sendEvent(try key("\u{1b}", 53, in: window))
    try await until("Escape closes it") { closing.moves == [true, false] }
  }

  @Test func asksInPlaceOfAnOpenCard() {
    let signIn = NewSignIn(
      id: "1", device: Device(app: "safari", system: "ipad"), signedInAt: .now)
    let shown = ShownCards()
    let writing = Writing(draft: .constant(""), newSignIns: [signIn])

    shown.opened = CardPage(google, at: .temporaryDirectory)
    shown.open(signIn.card, in: writing, openURL: OpenURLAction { _ in .discarded })
    #expect(shown.id == signIn.id)
    #expect(shown.opened == nil)
  }

  @Test func staysInTheMiddleOnceTheChatStarts() async throws {
    try await withARealCard { card, page in
      let chat = Chat()
      (chat.isClosed, chat.broken, chat.page) = (true, [card], page)
      let window = try shown(Chatting(chat: chat))

      try await until("It has loaded") { chat.shown.first?.isReady == true }
      let page = try #require(chat.shown.first)
      _ = try await page.web.callJavaScript("window.typed = 'half'")
      chat.items = [ThreadItem(id: "1", kind: .connected("Hello"))]
      try await until("It can be closed") { window.isShowingCard }
      try await Task.sleep(for: .milliseconds(500))
      #expect(chat.shown.first === page)
      #expect(try await page.web.callJavaScript("return window.typed") as? String == "half")
      try window.press("Close")
      try await until("The chat shows") { window.says("Hello") }
    }
  }

  @Test func closesWithTheWindowAndOpensAgain() async throws {
    let open = OpenLumkin(
      to: try await RealLumkin.connected().session,
      for: Account(
        saved: SavedSession(service: "test-\(UUID().uuidString)"), drafts: try .some(),
        files: .some()), telling: .quiet)
    let threads = open.lumkin.threads
    let cards = threads.main.composer.shownCards
    func appears() throws -> NSWindow {
      try shown(ReadingView(connected: open, presence: Presence()).followsLanguage())
    }

    open.follow()
    defer { open.leave() }
    try await until("The chat is there") { threads.main.isLoaded && open.lumkin.hasModel != nil }
    for _ in 1...2 {
      let window = try appears()
      try await until("It has a message box") {
        threads.hasWindow && window.all(NSTextView.self).first != nil
      }
      cards.first = CardPage(model, at: .temporaryDirectory)
      try await until("It shows") { window.all(WKWebView.self).first != nil }
      #expect(!open.isQuiet)
      window.hide()
      try await until("It has let go") { cards.first == nil }
      #expect(open.isQuiet)
    }
  }

  @Test func opensTheBrowserInItsOwnWindowAndKeepsTheCard() async throws {
    let chat = Chat()
    chat.cards = [google]
    let window = try shown(Chatting(chat: chat))
    defer { window.hide() }
    let card = CardPage(google, at: .temporaryDirectory)
    let address = try #require(URL(string: "https://lumkin.example.com/live/main"))

    chat.shown.opened = card
    try await until("It's open") { window.all(WKWebView.self).first != nil }
    card.link = .live(address)
    try await until("It can be opened again") { card.link == nil }
    #expect(chat.shown.opened === card)
  }

  @Test func scrollsPastACardThatIsTallerThanTheWindow() async throws {
    try await withARealCard { card, page in
      let chat = Chat()
      (chat.isClosed, chat.broken, chat.page) = (true, [card], page)
      let window = try shown(Chatting(chat: chat))

      window.resize(to: CGSize(width: 480, height: 440))
      try await until("It has loaded") { chat.shown.first?.isReady == true }
      try await Task.sleep(for: .milliseconds(500))
      let page = try #require(window.all(WKWebView.self).first)
      let scroll = ShownScroll(view: try #require(page.enclosingScrollView))
      let over = try #require(window.all(ScrollingView.self).first)
      let before = scroll.offset

      #expect(scroll.contentHeight > scroll.room)
      #expect(over.convert(over.bounds, to: nil) == page.convert(page.bounds, to: nil))
      #expect(over.taker(of: .scrollWheel) === over)
      #expect(over.taker(of: .leftMouseDown) == nil)
      try await until("The window scrolls") {
        roll(over, by: -20, phase: .changed)
        return scroll.offset > before + 40
      }
    }
  }

  @Test func showsNoScrollbarWhileACardChangesItsHeight() async throws {
    let server = try await RealLumkin.connected()

    try await following(on: server) { lumkin in
      let main = lumkin.threads.main

      try await RealLumkin.say("Are you signed in?")
      try await until("The model is disconnected") { !lumkin.broken(in: main).isEmpty }
      let card = try #require(lumkin.broken(in: main).first)
      let page = CardPage(card, at: server.page(of: card), on: server)
      let window = try shown(
        VStack {
          FirstCard(page: page, close: nil).frame(width: 448)
          Spacer()
        }
        .frame(width: 480, height: 800))

      window.orderFrontRegardless()
      try await until("It has loaded") { page.isReady }
      try await until("It needs no scrollbar") { try await scrollbar(of: page) == "none" }
      page.startAgain()
      try await until("It starts again") { page.web.isLoading }
      try await until("It has loaded again") { !page.web.isLoading }
      try await until("It still needs none") { try await scrollbar(of: page) == "none" }
      _ = try await press("Reconnect", in: page)
      for words in ["OpenAI", "Back", "Anthropic", "Back"] {
        let seen = try await press(words, in: page)

        #expect(seen.change > 20, "\(words) changes the height")
        #expect(seen.scrollbar == 0, "\(words) shows a scrollbar")
      }

      try await RealLumkin.page("POST", "connections/model", ["provider": "openai_api"])
      try await until("The model works again") { lumkin.broken(in: main).isEmpty }
    }
  }

  @Test func leavesHalfTheWindowToTheChat() async throws {
    try await withARealCard { card, page in
      let chat = Chat()
      chat.items = [ThreadItem(id: "1", kind: .connected("Hello"))]
      (chat.cards, chat.page) = ([card], page)
      let window = try shown(Chatting(chat: chat))
      @MainActor func height() -> CGFloat? { window.all(WKWebView.self).first?.bounds.height }

      try await until("The row is there") { window.canPress(card.title) }
      try window.press(card.title)
      for tall in [700.0, 440] {
        window.resize(to: CGSize(width: 480, height: tall))
        try await until("It takes half of \(tall)") {
          let room = window.contentView?.bounds.height ?? 0
          return chat.shown.opened?.isReady == true
            && height().map { abs($0 - room / 2) < 1 } == true
        }
      }
      let opened = try #require(chat.shown.opened)
      #expect(try await scrollbar(of: opened) == "auto")
    }
  }

  @Test func loadsWhenOpenedAgainWhileItCloses() async throws {
    try await withARealCard { card, page in
      let chat = Chat()
      chat.items = [ThreadItem(id: "1", kind: .connected("Hello"))]
      (chat.cards, chat.page) = ([card], page)
      let window = try shown(Chatting(chat: chat))

      try await until("The row is there") { window.canPress(card.title) }
      try window.press(card.title)
      try await until("It has loaded") { chat.shown.opened?.isReady == true }
      chat.shown.close()
      try await Task.sleep(for: .milliseconds(50))
      chat.shown.opened = page(card)
      try await until("It has loaded again") { chat.shown.opened?.isReady == true }
    }
  }

  @Test func closesACardWithItsThread() throws {
    let threads = LiveThreads(server: .nowhere, drafts: try .some())

    threads.open(
      on: try JSONDecoder().decode(
        ThreadEvent.self,
        from: Data(#"{"id":"e","seq":1,"createdAt":1,"threadId":"main","type":"nothing"}"#.utf8)),
      id: "side")
    let cards = try #require(threads.side).composer.shownCards
    cards.opened = CardPage(google, at: .temporaryDirectory)
    #expect(threads.hasOpenCard)
    threads.close()
    #expect(cards.opened == nil)
    #expect(!threads.hasOpenCard)
  }

  @Test func leavesAnotherCardOpenWhenAnAnswerArrivesLate() async throws {
    let signIn = NewSignIn(
      id: "1", device: Device(app: "safari", system: "ipad"), signedInAt: .now)
    let chat = Chat()
    let (answers, answered) = AsyncStream<Void>.makeStream()
    chat.shown.asked = .signIn(signIn)
    let writing = Writing(
      draft: .constant(""), shown: chat.shown, newSignIns: [signIn],
      answer: { _, _ in for await _ in answers { return } })
    let window = try shown(
      AskedCard(question: .signIn(signIn), writing: writing, cards: chat.shown))

    try await until("It asks") { window.canPress("Yes, it was me") }
    try window.press("Yes, it was me")
    try await until("It's sending") { !window.canPress("No, sign it out") }
    chat.shown.opened = CardPage(google, at: .temporaryDirectory)
    answered.yield()
    try await Task.sleep(for: .milliseconds(200))
    #expect(chat.shown.opened != nil)
  }
}
