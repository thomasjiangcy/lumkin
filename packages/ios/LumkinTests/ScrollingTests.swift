import AVFoundation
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
  private let window: UIWindow

  init(_ items: [ThreadItem], still: Bool = false, kept: KeptFiles = .some()) throws {
    shelf = FileShelf(source: .lumkin(.nowhere, kept: kept))
    shown = Shown(items)
    window = try LumkinTests.shown(Showing(shown: shown, shelf: shelf, still: still))
  }

  var scroll: UIScrollView? {
    var views: [UIView] = [window]
    while let view = views.popLast() {
      if let scroll = view as? UIScrollView { return scroll }
      views += view.subviews
    }
    return nil
  }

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
    window.frame.size.width -= width
  }

  func growMessageBox(by height: CGFloat) {
    shown.messageBox += height
  }

  func button(_ label: String) -> NSObject? { window.button(label) }

  func press(_ label: String) throws { try window.press(label) }

  func top(of label: String) throws -> CGFloat {
    try #require(button(label)).accessibilityFrame.minY
  }

  func settled() async throws -> (top: CGFloat, left: CGFloat, height: CGFloat) {
    var last = CGFloat.nan
    var still = 0

    while still < 15 {
      try await Task.sleep(for: .milliseconds(20))
      let top = try #require(scroll).contentOffset.y
      still = top == last ? still + 1 : 0
      last = top
    }
    let scroll = try #require(scroll)
    let insets = scroll.adjustedContentInset
    let height = scroll.bounds.height - insets.top - insets.bottom
    let top = scroll.contentOffset.y + insets.top
    return (top, scroll.contentSize.height - top - height, height)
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
    let picture = UIGraphicsImageRenderer(size: CGSize(width: 80, height: 100)).pngData {
      $0.fill(CGRect(x: 0, y: 0, width: 80, height: 100))
    }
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
      screen.scroll?.contentOffset.y -= 12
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
      places.insert(scroll.layer.presentation()?.bounds.minY ?? scroll.contentOffset.y)
    }

    #expect(abs(try await screen.settled().left) < 1)
    #expect(places.count < 4)
  }

  @Test func slidesUpWithTheKeyboard() async throws {
    let screen = try Screen(talk(0..<30))
    _ = try await screen.settled()
    try await Task.sleep(for: .milliseconds(500))
    let scroll = try #require(screen.scroll)
    let start = scroll.contentOffset.y

    screen.growMessageBox(by: 300)
    var places: Set<CGFloat> = []
    for _ in 1...60 {
      try await Task.sleep(for: .milliseconds(10))
      places.insert(scroll.layer.presentation()?.bounds.minY ?? scroll.contentOffset.y)
    }

    #expect(abs(try await screen.settled().left) < 1)
    #expect(places.filter { $0 > start + 10 && $0 < start + 290 }.count > 3)
  }

  @Test func staysPutOnceScrolledUp() async throws {
    let screen = try Screen(talk(0..<30))
    _ = try await screen.settled()

    screen.scroll?.setContentOffset(CGPoint(x: 0, y: 400), animated: true)
    let before = try await screen.settled()
    screen.show(talk(0..<31))
    let after = try await screen.settled()

    #expect(before.left > 100)
    #expect(abs(after.top - before.top) < 1)
  }

  @Test func keepsYourPlaceAsALongMessageOpensAndCloses() async throws {
    let screen = try Screen(talk(0..<10) + [long("long")] + talk(10..<20))
    _ = try await screen.settled()
    let end = try #require(screen.scroll).contentSize.height

    screen.scroll?.contentOffset.y += try screen.top(of: "Show all") - 400
    let folded = try await screen.settled()
    try screen.press("Show all")
    let open = try await screen.settled()

    #expect(abs(open.top - folded.top) < 1)
    #expect(try #require(screen.scroll).contentSize.height > end + 500)

    screen.scroll?.contentOffset.y += try screen.top(of: "Show less") - 400
    _ = try await screen.settled()
    try screen.press("Show less")
    let closed = try await screen.settled()

    #expect(abs(try screen.top(of: "Show all") - 400) < 1)
    #expect(abs(closed.top - folded.top) < 1)
    #expect(abs(try #require(screen.scroll).contentSize.height - end) < 1)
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

    screen.scroll?.contentOffset.y += try screen.top(of: "Searched the web") - 200
    _ = try await screen.settled()
    try screen.press("Searched the web")
    _ = try await screen.settled()
    let row = "Rooms, 12 pages found"
    screen.scroll?.contentOffset.y += try screen.top(of: row) - 300
    let before = try await screen.settled()
    try screen.press(row)
    let open = try await screen.settled()
    #expect(screen.button("Room 12, 12.example") != nil)
    #expect(abs(open.top - before.top) < 1)

    try screen.press(row)
    let closed = try await screen.settled()
    #expect(screen.button("Room 12, 12.example") == nil)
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

    screen.scroll?.contentOffset.y += try screen.top(of: "Show less") - 400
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

    #expect(screen.button("Show all") == nil)
    screen.show([long("long")])
    _ = try await screen.settled()
    #expect(screen.button("Show all") != nil)
  }

  @Test func staysAtTheEndWhenEarlierMessagesAreLetGo() async throws {
    let screen = try Screen(talk(0..<60))
    let opened = try await screen.settled()
    let end = try #require(screen.scroll).contentOffset

    screen.letGo(of: 80)
    screen.scroll?.setContentOffset(CGPoint(x: 0, y: end.y - 2000), animated: true)
    _ = try await screen.settled()
    #expect(screen.shown.conversation.items.count == 120)
    screen.scroll?.setContentOffset(end, animated: true)
    try await until("They're let go") { screen.shown.conversation.items.count == 40 }

    let place = try await screen.settled()
    #expect(abs(place.left) < 1)
    #expect(place.top < opened.top)
  }

  @Test func keepsThePlaceWhenEarlierMessagesComeIn() async throws {
    let parent = [lumkin("parent"), ThreadItem(id: "day", kind: .day("Today"))]
    let screen = try Screen(parent + talk(20..<40))
    _ = try await screen.settled()

    screen.scroll?.setContentOffset(CGPoint(x: 0, y: 300), animated: true)
    let before = try await screen.settled()
    screen.showEarlier(parent + talk(0..<40))
    let after = try await screen.settled()

    #expect(before.left > 100)
    #expect(after.top > before.top + 500)
    #expect(abs(after.left - before.left) < 1)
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

extension FileSource {
  fileprivate static func playing(
    _ video: @escaping @MainActor (SentFile) -> AVURLAsset?
  ) -> FileSource {
    let real = FileSource.lumkin(.nowhere, kept: .some())

    return FileSource(
      fetch: real.fetch, touched: real.touched, asset: video, upload: real.upload,
      transcribe: real.transcribe)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ViewerTests {
  @Test(arguments: [0, 1, 2]) func staysOnThePhotoYouOpened(first: Int) async throws {
    let files = (0..<3).map { SentFile(hash: "\($0)", mediaType: "image/png") }
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      PictureViewer(files: files, first: first, shape: 1).environment(shelf))

    for size in [
      CGSize(width: 390, height: 800), .init(width: 390, height: 500),
      .init(width: 700, height: 500),
    ] {
      window.frame = CGRect(origin: .zero, size: size)
      try await until("It shows photo \(first + 1) at \(size)") {
        window.layoutIfNeeded()
        guard let pages = window.pages else { return false }
        return pages.bounds.width == size.width
          && pages.contentOffset.x == CGFloat(first) * size.width
      }
      try await Task.sleep(for: .milliseconds(300))
      #expect(window.pages?.contentOffset.x == CGFloat(first) * size.width)
    }
  }

  @Test func opensOnThePhotoYouPressed() async throws {
    let files = (0..<3).map { SentFile(hash: "\($0)", mediaType: "image/png") }
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      PictureViewer(files: files, first: 1, shape: 1).environment(shelf))

    try await until("The photos show") { window.pages != nil }
    let pages = try #require(window.pages)
    var places: Set<CGFloat> = []
    for _ in 1...60 {
      try await Task.sleep(for: .milliseconds(10))
      places.insert(pages.layer.presentation()?.bounds.minX ?? pages.contentOffset.x)
    }
    #expect(places == [pages.bounds.width])
  }

  @Test func hidesTheClockBehindAPicture() async throws {
    let photo = SentFile(hash: "photo", mediaType: "image/png", name: "dusk.png")
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      Color.clear.fullScreenCover(isPresented: .constant(true)) {
        PictureViewer(files: [photo], first: 0, shape: 1).environment(shelf)
      })

    try await until("The clock is hidden") {
      window.windowScene?.statusBarManager?.isStatusBarHidden == true
    }
    #expect(window.button("Share…") != nil)
    window.rootViewController?.dismiss(animated: false)
  }

  @Test func letsGoOfVideosYouHavePassed() async throws {
    let files = (0..<6).map { SentFile(hash: "\($0)", mediaType: "video/mp4") }
    var opened: [() -> AVURLAsset?] = []
    let source = FileSource.playing { file in
      let asset = AVURLAsset(url: URL(filePath: "/nowhere/\(file.hash ?? "").mp4"))
      opened.append { [weak asset] in asset }
      return asset
    }
    let window = try shown(
      PictureViewer(files: files, first: 0, shape: 1).environment(FileShelf(source: source)))

    try await until("The videos show") { window.pages != nil }
    try await Task.sleep(for: .milliseconds(500))
    for place in 1..<files.count { try await window.turn(to: place) }
    try await until("Only those near are left") { opened.count { $0() != nil } <= 2 }
  }

  @Test func sharesAPictureWithoutWaiting() async throws {
    let kept = KeptFiles.some()
    let photo = SentFile(hash: "photo", mediaType: "image/png", name: "dusk.png")
    let drawn = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
    let size = CGSize(width: 80, height: 60)
    try UIGraphicsImageRenderer(size: size).pngData { $0.fill(CGRect(origin: .zero, size: size)) }
      .write(to: drawn)
    try kept.keep(drawn, at: kept.place(for: photo, hash: "photo"))

    let shelf = FileShelf(source: .lumkin(.nowhere, kept: kept))
    let window = try shown(PictureViewer(files: [photo], first: 0, shape: 1).environment(shelf))
    try await until("The picture shows") {
      window.says("dusk.png") && window.button("Share…") != nil
    }
    try await Task.sleep(for: .milliseconds(500))

    var waits: [Duration] = []
    for _ in 1...2 {
      let pressed = ContinuousClock.now
      try #require(window.button("Share…") as? UIControl).sendActions(for: .touchUpInside)
      try await until("The share card shows") { window.isSharing }
      waits.append(ContinuousClock.now - pressed)
      window.rootViewController?.dismiss(animated: false)
      try await until("The share card is gone") { !window.isSharing }
    }
    #expect(waits[1] < .seconds(1.5))
  }
}

extension UIView {
  fileprivate func turn(to place: Int) async throws {
    let pages = try #require(pages)
    let start = CGPoint(x: CGFloat(place) * pages.bounds.width, y: pages.contentOffset.y)

    pages.setContentOffset(start, animated: true)
    try await until("It has turned to \(place + 1)") { pages.contentOffset.x == start.x }
    try await Task.sleep(for: .milliseconds(100))
  }

  fileprivate var pages: UIScrollView? {
    if let scroll = self as? UIScrollView, scroll.contentSize.width > scroll.bounds.width * 2 {
      return scroll
    }
    return subviews.lazy.compactMap(\.pages).first
  }
}

extension UIWindow {
  fileprivate var isSharing: Bool {
    sequence(first: rootViewController, next: { $0?.presentedViewController })
      .contains { ($0 as? UIActivityViewController)?.viewIfLoaded?.window != nil }
  }
}
