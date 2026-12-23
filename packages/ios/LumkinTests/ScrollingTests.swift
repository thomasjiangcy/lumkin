import Observation
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Shown {
  var conversation: Conversation
  @ObservationIgnored var next: [ThreadItem]?

  init(_ items: [ThreadItem]) {
    conversation = Conversation(items: items)
  }
}

private struct Showing: View {
  let shown: Shown

  var body: some View {
    ConversationScreen(conversation: shown.conversation)
      .onChange(of: shown.conversation.items) {
        guard let next = shown.next else { return }
        shown.next = nil
        Task { shown.conversation.items = next }
      }
  }
}

private final class Screen {
  let shown: Shown
  private let window: UIWindow

  init(_ items: [ThreadItem]) throws {
    shown = Shown(items)
    let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
    window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(rootView: Showing(shown: shown))
    window.makeKeyAndVisible()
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
    shown.conversation.earlierShown += 1
  }

  func narrow(by width: CGFloat) {
    window.frame.size.width -= width
  }

  func growMessageBox(by height: CGFloat) {
    window.rootViewController?.additionalSafeAreaInsets.bottom += height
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
