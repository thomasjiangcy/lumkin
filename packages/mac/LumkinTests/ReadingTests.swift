import AppKit
import SwiftUI
import Testing

@testable import Lumkin

nonisolated private let reply = """
  ## In short

  Both **fit** four. [The Prince](https://prince.example.com) is closer.

  1. Book
     - a cot

  | A | B |
  | - | - |
  | 1 | 2 |

  The rest can wait.
  """

@Observable private final class Setting { var redraws = 0 }

private struct Said: View {
  let text: String
  var setting = Setting()
  var open: () -> Void = {}
  var openLink: (URL) -> Void = { _ in }

  var body: some View {
    let _ = setting.redraws

    Bubble(
      id: "1", message: Message(text: text), mine: false, last: true, selected: false, open: open,
      toggle: { _, change in change() }
    )
    .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
    .environment(FileOpener())
    .environment(
      \.openURL,
      OpenURLAction { link in
        openLink(link)
        return .handled
      })
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ReadingTests {
  private func texts(_ window: NSWindow, _ count: Int = 1) async throws -> [SelectingView] {
    try await until("The text shows") { window.all(SelectingView.self).count == count }
    return window.all(SelectingView.self)
  }

  private func click(_ view: SelectingView, _ type: NSEvent.EventType) throws -> NSEvent {
    try #require(
      NSEvent.mouseEvent(
        with: type, location: view.convert(CGPoint(x: 4, y: 12), to: nil), modifierFlags: [],
        timestamp: 0, windowNumber: view.window?.windowNumber ?? 0, context: nil, eventNumber: 0,
        clickCount: 1, pressure: 1))
  }

  @Test func selectsAcrossParagraphsHeadingsAndLists() async throws {
    let views = try await texts(shown(Said(text: reply)), 2)

    #expect(
      views.map(\.string) == [
        "In short\n\nBoth fit four. The Prince is closer.\n\n1. Book\n• a cot",
        "The rest can wait.",
      ])
    #expect(views.allSatisfy { $0.isSelectable && !$0.isEditable })
  }

  @Test(arguments: [
    "Boots", "两双靴子和一张婴儿床，还有一把雨伞，星期五之前要准备好。",
    "- Boots\n- Two jumpers and a coat for the evening walk\n  - a cot", "## In short\n\nBoth fit.",
  ]) func showsEveryLine(text: String) async throws {
    let view = try #require(try await texts(shown(Said(text: text).frame(width: 220))).first)
    let layout = try #require(view.textLayoutManager)
    layout.ensureLayout(for: layout.documentRange)

    #expect(layout.usageBoundsForTextContainer.maxY <= view.bounds.height + 1)
    #expect(layout.usageBoundsForTextContainer.maxX <= view.bounds.width + 1)
    #expect(view.bounds.width <= 220)
  }

  @Test func keepsWhatIsSelectedWhileTheThreadChanges() async throws {
    let setting = Setting()
    let window = try shown(Said(text: "两双靴子 and a cot", setting: setting))
    let view = try #require(try await texts(window).first)
    let first = NSRange(location: 0, length: 4)

    #expect(window.makeFirstResponder(view))
    view.setSelectedRange(first)
    setting.redraws += 1
    try await Task.sleep(for: .milliseconds(200))
    #expect(view.selectedRange() == first)

    #expect(window.makeFirstResponder(nil))
    #expect(view.selectedRange().length == 0)
  }

  @Test func opensALinkTheWayTheAppDoes() async throws {
    var opened: [URL] = []
    let view = try #require(
      try await texts(shown(Said(text: reply, openLink: { opened.append($0) })), 2).first)

    let at = (view.string as NSString).range(of: "The Prince").location
    let link = try #require(view.textStorage?.attribute(.link, at: at, effectiveRange: nil))
    view.clicked(onLink: link, at: at)
    #expect(opened.map(\.absoluteString) == ["https://prince.example.com"])
  }

  @Test func offersReplyAndCopyWithARightClick() async throws {
    var opened = 0
    let view = try #require(
      try await texts(shown(Said(text: "Boots and a cot", open: { opened += 1 }))).first)
    let menu = try #require(view.menu(for: click(view, .rightMouseDown)))

    #expect(menu.items.prefix(3).map(\.title) == ["Reply in thread", "Copy message", ""])
    menu.performActionForItem(at: 0)
    #expect(opened == 1)
  }

  @Test func opensAThreadBesideTheConversation() async throws {
    let beside = Beside()
    let window = try shown(Reading(beside: beside))
    window.resize(to: CGSize(width: 1120, height: 780))

    try await until("The conversation shows") { window.button("2 replies") != nil }
    try window.press("2 replies")
    try await until("The thread shows") { window.button("Close") != nil }
    try await until("Typing goes to the thread") { window.typingIn == "Reply in thread" }
    #expect(beside.opened == "3")

    try window.press("Close")
    try await until("The thread is gone") { window.button("Close") == nil }
    #expect(beside.opened == nil)
    try await until("Typing goes to Lumkin") { window.typingIn == "Write to Lumkin" }
  }
}

extension NSWindow {
  fileprivate var typingIn: String? { (firstResponder as? TypingView)?.accessibilityLabel() }
}

@Observable private final class Beside { var opened: String? }

private struct Reading: View {
  let beside: Beside

  private let main = ThreadItem(
    id: "3",
    kind: .lumkin(
      Message(
        text: "Two are close.",
        thread: ThreadOn(
          id: "side", parentEventId: "3", replies: 2, latest: nil, working: false, unread: false,
          asking: false), event: "3")), event: "3")
  private let side = ThreadItem(id: "4", kind: .you(Message(text: "Which is closer?")))

  var body: some View {
    ReadingWindow(
      main: Conversation(items: [main], writing: Writing(draft: .constant(""))),
      side: beside.opened.map { _ in
        Conversation(items: [side], writing: Writing(draft: .constant("")))
      },
      opened: beside.opened, connection: .connected, lumkin: "lumkin.example.com",
      open: { beside.opened = $0 }, close: { beside.opened = nil }
    )
    .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
  }
}
