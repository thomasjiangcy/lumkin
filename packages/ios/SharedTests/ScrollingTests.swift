import Observation
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Shown {
  var conversation: Conversation
  var messageBox: CGFloat = 0
  @ObservationIgnored var next: [ThreadItem]?

  init(_ items: [ThreadItem]) {
    conversation = Conversation(items: items)
  }
}

private struct Showing: View {
  let shown: Shown
  let shelf: FileShelf
  let still: Bool

  var body: some View {
    ConversationScreen(conversation: shown.conversation)
      .safeAreaBar(edge: .bottom, spacing: 0) { Color.clear.frame(height: shown.messageBox) }
      .environment(shelf)
      .environment(\._accessibilityReduceMotion, still)
      .onChange(of: shown.conversation.items) {
        guard let next = shown.next else { return }
        shown.next = nil
        Task { shown.conversation.items = next }
      }
  }
}

private final class Screen {
  let shown: Shown
  let shelf: FileShelf
  private let window: ShownWindow

  init(_ items: [ThreadItem], still: Bool = false, kept: KeptFiles = .some()) throws {
    shelf = FileShelf(source: .lumkin(.nowhere, kept: kept))
    shown = Shown(items)
    window = try LumkinTests.shown(Showing(shown: shown, shelf: shelf, still: still))
  }

  var scroll: ShownScroll? { window.scroll }

  func show(_ items: [ThreadItem]) {
    shown.conversation.items = items
  }

  func show(_ items: [ThreadItem], thenAtOnce next: [ThreadItem]) {
    shown.next = next
    shown.conversation.items = items
  }

  func showEarlier(_ items: [ThreadItem]) {
    shown.conversation.items = items
    shown.conversation.earlierChanges += 1
  }

  func letGo(of earlier: Int) {
    shown.conversation.letGoOfEarlier = { [shown] in
      shown.conversation.items.removeFirst(earlier)
      shown.conversation.earlierChanges += 1
      shown.conversation.letGoOfEarlier = {}
    }
  }

  func narrow(by width: CGFloat) {
    window.resize(to: CGSize(width: window.frame.width - width, height: window.frame.height))
  }

  func growMessageBox(by height: CGFloat) {
    shown.messageBox += height
  }

  func has(_ label: String) -> Bool { window.button(label) != nil }

  func press(_ label: String) throws { try window.press(label) }

  func top(of label: String) throws -> CGFloat {
    try window.top(of: label)
  }

  func bring(_ label: String, to top: CGFloat) throws {
    let scroll = try #require(scroll)
    scroll.slide(to: scroll.offset + (try self.top(of: label)) - top)
  }

  func settled() async throws -> (top: CGFloat, left: CGFloat, height: CGFloat) {
    var last = CGFloat.nan
    var still = 0

    while still < 15 {
      try await Task.sleep(for: .milliseconds(20))
      let top = try #require(scroll).offset
      still = top == last ? still + 1 : 0
      last = top
    }
    let scroll = try #require(scroll)
    let height = scroll.room
    let top = scroll.offset + scroll.topInset
    return (top, scroll.contentHeight - top - height, height)
  }
}

private func you(_ id: String) -> ThreadItem {
  ThreadItem(id: id, kind: .you(Message(text: "And what about \(id)?")))
}

private func long(_ id: String) -> ThreadItem {
  let text = (1...60).map { "Packing \($0)" }.joined(separator: "\n")
  return ThreadItem(id: id, kind: .you(Message(text: text)))
}

private func lumkin(_ id: String, paragraphs: Int = 1) -> ThreadItem {
  let text = Array(repeating: "It leaves at nine and gets in at ten.", count: paragraphs)
  return ThreadItem(id: id, kind: .lumkin(Message(text: text.joined(separator: "\n\n"))))
}

private func talk(_ turns: Range<Int>) -> [ThreadItem] {
  turns.flatMap { [you("you \($0)"), lumkin("lumkin \($0)")] }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ScrollingTests {
  @Test func opensAtTheEnd() async throws {
    let place = try await Screen(talk(0..<30)).settled()

    #expect(abs(place.left) < 1)
    #expect(place.top > place.height)
  }

  @Test func opensAtTheFirstNewReply() async throws {
    let screen = try Screen(
      talk(0..<10) + [ThreadItem(id: "new", kind: .new)] + talk(10..<40))
    let place = try await screen.settled()

    #expect(place.top > place.height / 2)
    #expect(place.left > place.height)
  }

  @Test func goesToTheMessageThatWasTapped() async throws {
    let reply = ThreadItem(id: "reply", kind: .lumkin(Message(text: "Seven.")), event: "event")
    let screen = try Screen(talk(0..<20) + [reply] + talk(20..<40))
    let end = try await screen.settled()

    screen.shown.conversation.goal = Goal(id: "event")
    let place = try await screen.settled()

    #expect(place.left > place.height)
    #expect(place.top > place.height)
    #expect(place.top < end.top - place.height)
  }

  @Test(arguments: [1, 4, 30], [20, 200])
  func followsALongReplyToItsStart(turnsBefore: Int, wait: Int) async throws {
    let screen = try Screen(talk(0..<turnsBefore))
    let before = try await screen.settled()
    try await Task.sleep(for: .seconds(1))
    let asked = talk(0..<turnsBefore) + [you("last")]

    screen.show(asked + [ThreadItem(id: "reply", kind: .working(nil))])
    try await Task.sleep(for: .milliseconds(wait))
    screen.show(asked + [lumkin("reply", paragraphs: 60)])
    let place = try await screen.settled()

    #expect(place.top > before.top + 50)
    #expect(place.left > place.height)
  }

  @Test(arguments: [1, 30])
  func showsAReplyThatArrivesAsItStartsToScroll(turnsBefore: Int) async throws {
    let screen = try Screen(talk(0..<turnsBefore))
    let before = try await screen.settled()
    let asked = talk(0..<turnsBefore) + [you("last")]

    screen.show(
      asked + [ThreadItem(id: "reply", kind: .working(nil))],
      thenAtOnce: asked + [lumkin("reply", paragraphs: 60)])
    let place = try await screen.settled()

    #expect(place.top > before.top + 50)
    #expect(place.left > place.height)
  }

  @Test func followsAfterOpeningOnNewRepliesThatFit() async throws {
    let opened = talk(0..<1) + [ThreadItem(id: "new", kind: .new)] + talk(1..<4)
    let screen = try Screen(opened)
    _ = try await screen.settled()

    screen.show(opened + [you("last"), lumkin("reply", paragraphs: 60)])
    let place = try await screen.settled()

    #expect(place.top > 100)
    #expect(place.left > place.height)
  }

  @Test func followsAShortReplyToItsEnd() async throws {
    let screen = try Screen(talk(0..<30))
    _ = try await screen.settled()

    try await Task.sleep(for: .seconds(1))
    screen.show(talk(0..<31))
    #expect(abs(try await screen.settled().left) < 1)
  }

  @Test func staysAtTheEndWhenAPhotoLoadsLate() async throws {
    let kept = KeptFiles.some()
    let photo = SentFile(hash: "tall", mediaType: "image/png")
    let picture = try #require(drawn(CGSize(width: 80, height: 100)))
    let screen = try Screen(
      talk(0..<30) + [
        you("last"), ThreadItem(id: "photo", kind: .lumkin(Message(files: [photo]))),
        lumkin("reply"),
      ], kept: kept)
    let before = try await screen.settled()

    try await Task.sleep(for: .seconds(1.2))
    let place = kept.place(for: photo, hash: "tall")
    try FileManager.default.createDirectory(
      at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    try picture.write(to: place)
    try await until("The photo has loaded") { screen.shelf.shape(of: photo) != nil }
    let after = try await screen.settled()

    #expect(after.top > before.top + 40)
    #expect(abs(after.left) < 1)
  }

  @Test func staysAtTheEndWhileTheMessageBoxGrows() async throws {
    let screen = try Screen(talk(0..<20) + [you("last"), lumkin("reply", paragraphs: 14)])
    _ = try await screen.settled()

    for _ in 0..<4 {
      screen.scroll?.offset -= 12
      try await Task.sleep(for: .milliseconds(100))
      screen.growMessageBox(by: 100)
      #expect(abs(try await screen.settled().left) < 1)
    }
  }

  @Test func opensWithoutSliding() async throws {
    let screen = try Screen(talk(0..<30))
    try await until("The chat shows") { screen.scroll != nil }
    let scroll = try #require(screen.scroll)
    screen.growMessageBox(by: 100)

    var places: Set<CGFloat> = []
    for _ in 1...40 {
      try await Task.sleep(for: .milliseconds(10))
      places.insert(scroll.shownOffset)
    }

    #expect(abs(try await screen.settled().left) < 1)
    #expect(places.count < 4)
  }

  @Test func slidesUpWithTheKeyboard() async throws {
    let screen = try Screen(talk(0..<30))
    _ = try await screen.settled()
    try await Task.sleep(for: .milliseconds(500))
    let scroll = try #require(screen.scroll)
    let start = scroll.offset

    screen.growMessageBox(by: 300)
    var places: Set<CGFloat> = []
    for _ in 1...60 {
      try await Task.sleep(for: .milliseconds(10))
      places.insert(scroll.shownOffset)
    }

    #expect(abs(try await screen.settled().left) < 1)
    #expect(places.filter { $0 > start + 10 && $0 < start + 290 }.count > 3)
  }

  @Test func staysPutOnceScrolledUp() async throws {
    let screen = try Screen(talk(0..<30))
    _ = try await screen.settled()

    screen.scroll?.slide(to: 400)
    let before = try await screen.settled()
    screen.show(talk(0..<31))
    let after = try await screen.settled()

    #expect(before.left > 100)
    #expect(abs(after.top - before.top) < 1)
  }

  @Test func keepsYourPlaceAsALongMessageOpensAndCloses() async throws {
    let screen = try Screen(talk(0..<10) + [long("long")] + talk(10..<20))
    _ = try await screen.settled()
    let end = try #require(screen.scroll).contentHeight

    try screen.bring("Show all", to: 400)
    let folded = try await screen.settled()
    try screen.press("Show all")
    let open = try await screen.settled()

    #expect(abs(open.top - folded.top) < 1)
    #expect(try #require(screen.scroll).contentHeight > end + 500)

    try screen.bring("Show less", to: 400)
    _ = try await screen.settled()
    try screen.press("Show less")
    let closed = try await screen.settled()

    #expect(abs(try screen.top(of: "Show all") - 400) < 1)
    #expect(abs(closed.top - folded.top) < 1)
    #expect(abs(try #require(screen.scroll).contentHeight - end) < 1)
  }

  @Test func keepsThePressedStepInPlaceAsItsPagesOpenAndClose() async throws {
    let earlier = (1...30).map {
      Step(id: "thought \($0)", kind: .thought(heading: nil, text: "Looking at \($0)."))
    }
    let search = Step(
      id: "search", kind: .tool(ToolWords(for: "web__search", Arguments()), .done),
      subject: .search("Rooms"),
      pages: (1...12).map { ThreadEvent.Page(url: "https://\($0).example/", title: "Room \($0)") })
    let answer = ThreadItem(
      id: "answer", kind: .lumkin(Message(steps: earlier + [search], text: "Two look good.")))
    let screen = try Screen(talk(0..<10) + [answer] + talk(10..<30))
    _ = try await screen.settled()

    try screen.bring("Searched the web", to: 200)
    _ = try await screen.settled()
    try screen.press("Searched the web")
    _ = try await screen.settled()
    let row = "Rooms, 12 pages found"
    try screen.bring(row, to: 300)
    let before = try await screen.settled()
    try screen.press(row)
    let open = try await screen.settled()
    #expect(screen.has("Room 12, 12.example"))
    #expect(abs(open.top - before.top) < 1)

    try screen.press(row)
    let closed = try await screen.settled()
    #expect(!screen.has("Room 12, 12.example"))
    #expect(abs(closed.top - before.top) < 1)
    #expect(abs(try screen.top(of: row) - 300) < 1)
  }

  @Test(arguments: [false, true])
  func followsAgainOnlyOnceALongMessageCloses(still: Bool) async throws {
    let opened = talk(0..<10) + [long("long"), lumkin("reply")]
    let screen = try Screen(opened, still: still)
    let end = try await screen.settled()

    try screen.press("Show all")
    let open = try await screen.settled()
    screen.show(opened + talk(10..<11))
    let after = try await screen.settled()

    #expect(abs(end.left) < 1)
    #expect(open.left > 500)
    #expect(abs(after.top - open.top) < 1)

    try screen.bring("Show less", to: 400)
    _ = try await screen.settled()
    try screen.press("Show less")
    _ = try await screen.settled()
    screen.show(opened + talk(10..<14))
    #expect(abs(try await screen.settled().left) < 1)
  }

  @Test func foldsOnlyYourOwnLongMessages() async throws {
    let short = Array(repeating: "Milk", count: 13).joined(separator: "\n")
    let screen = try Screen([
      ThreadItem(id: "short", kind: .you(Message(text: short))), lumkin("reply", paragraphs: 60),
    ])
    _ = try await screen.settled()

    #expect(!screen.has("Show all"))
    screen.show([long("long")])
    _ = try await screen.settled()
    #expect(screen.has("Show all"))
  }

  @Test func staysAtTheEndWhenEarlierMessagesAreLetGo() async throws {
    let screen = try Screen(talk(0..<60))
    let opened = try await screen.settled()
    let end = try #require(screen.scroll).offset

    screen.letGo(of: 80)
    screen.scroll?.slide(to: end - 2000)
    _ = try await screen.settled()
    #expect(screen.shown.conversation.items.count == 120)
    screen.scroll?.slide(to: end)
    try await until("They're let go") { screen.shown.conversation.items.count == 40 }

    let place = try await screen.settled()
    #expect(abs(place.left) < 1)
    #expect(place.top < opened.top)
  }

  @Test func keepsThePlaceWhenEarlierMessagesComeIn() async throws {
    let parent = [lumkin("parent"), ThreadItem(id: "day", kind: .day("Today"))]
    let screen = try Screen(parent + talk(20..<40))
    _ = try await screen.settled()

    screen.scroll?.slide(to: 300)
    let before = try await screen.settled()
    screen.showEarlier(parent + talk(0..<40))
    let after = try await screen.settled()

    #expect(before.left > 100)
    #expect(after.top > before.top + 500)
    #expect(abs(after.left - before.left) < 1)
  }

  @Test func followsTheNewestAfterEarlierMessagesComeIn() async throws {
    let recent = talk(39..<40) + [you("last"), lumkin("reply", paragraphs: 60)]
    let screen = try Screen(recent)
    _ = try await screen.settled()

    screen.showEarlier(talk(0..<39) + recent)
    _ = try await screen.settled()
    screen.show(talk(0..<39) + recent + [lumkin("newest")])
    let place = try await screen.settled()

    #expect(abs(place.left) < 1)
  }

  @Test func staysAtTheStartOfALongReplyWhenTheScreenNarrows() async throws {
    let screen = try Screen(talk(0..<20))
    _ = try await screen.settled()
    screen.show(talk(0..<20) + [you("last"), lumkin("reply", paragraphs: 60)])
    let before = try await screen.settled()

    screen.narrow(by: 80)
    let after = try await screen.settled()

    #expect(before.left > before.height)
    #expect(after.left > after.height)
    #expect(after.top >= before.top)
  }
}
