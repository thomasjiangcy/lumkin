import SwiftUI
import Testing
import UIKit

@testable import Lumkin

nonisolated private let wide = """
  Both fit four.

  | | The Prince | Hotel Cypress |
  | - | - | - |
  | A night | ¥48,000 | ¥39,000 |
  | From the station | 5 minutes on foot | 10 minutes by bus |

  Breakfast is only included on weekdays.
  """

nonisolated private let reply = """
  ## In short

  Both **fit** four.

  1. Book
     - a cot

  | A | B |
  | - | - |
  | 1 | 2 |

  ```
  ./backup.sh
  ```

  The Prince is closer.
  """

@Observable private final class Setting { var redraws = 0 }

private struct Selectable: View {
  let text: String
  var setting = Setting()
  var was: CGSize?

  var body: some View {
    let _ = setting.redraws
    SelectableText(words: .said(text), color: .ink, was: was)
  }
}

@Observable private final class Lifting {
  var isLifted = false
  var isRaised = false
  var isDone = false
  var opened = 0
}

private struct Lift: View {
  let message: Message
  let mine: Bool
  let lifting: Lifting
  var opens = true

  private let place = CGRect(x: 60, y: 300, width: 280, height: 60)

  var body: some View {
    LiftedMessage(
      held: Held(
        id: "1", message: message, mine: mine, last: true,
        lifted: Lifted(
          place: place, words: nil, showsSteps: false),
        open: opens ? { lifting.opened += 1 } : nil),
      place: place,
      isLifted: Bindable(lifting).isLifted
    ) { act in
      lifting.isDone = true
      act?()
    }
  }
}

private struct Raising: View {
  let lifting: Lifting
  let lift: Lift

  var body: some View {
    Rectangle().background { Above(content: lifting.isRaised ? lift : nil) }
  }
}

extension UIView {
  fileprivate var selecting: UITextView? {
    self as? UITextView ?? subviews.lazy.compactMap(\.selecting).first
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct SelectingTests {
  private func selecting(_ window: UIWindow) async throws -> SelectingView {
    try await until("The text can be selected") { window.selecting?.isSelectable ?? false }
    return try #require(window.selecting as? SelectingView)
  }

  @Test func showsWhatWasSaidWithoutItsMarks() async throws {
    let window = try shown(Selectable(text: reply))
    let view = try await selecting(window)
    #expect(
      view.text
        == "In short\n\nBoth fit four.\n\n1. Book\n• a cot\n\nA\tB\n1\t2\n\n./backup.sh\n\nThe Prince is closer."
    )
    #expect(view.selectedRange.length == 0)
  }

  @Test(arguments: [
    reply, wide, "Boots", "两双靴子和一张婴儿床，还有一把雨伞，星期五之前要准备好。",
    "```\n./backup.sh\n```", "- Boots\n- Two jumpers and a coat for the evening walk\n  - a cot",
    "> Breakfast is only included on weekdays.\n\n---\n\nI can book either one.",
    "| | The Prince |\n| - | - |\n| From the station | 5 minutes on foot |\n| A night | ¥48,000 |",
  ])
  func takesTheRoomTheMessageTook(text: String) {
    let room = CGSize(width: 264, height: CGFloat.greatestFiniteMagnitude)
    let said = UIHostingController(rootView: Said(text: text)).sizeThatFits(in: room)
    let selectable = UIHostingController(
      rootView: SelectableText(words: .said(text), color: .ink, was: said)
    ).sizeThatFits(in: room)

    #expect(abs(said.height - selectable.height) < 2, "\(said.height) and \(selectable.height)")
  }

  @Test(arguments: [reply, wide]) func showsEveryWord(text: String) async throws {
    let room = CGSize(width: 264, height: CGFloat.greatestFiniteMagnitude)
    let said = UIHostingController(rootView: Said(text: text)).sizeThatFits(in: room)
    let window = try shown(
      Selectable(text: text, was: said).frame(width: said.width))
    let view = try await selecting(window)
    var last = CGRect.zero

    for word in view.text.split(whereSeparator: \.isWhitespace) {
      let range = NSRange(word.startIndex..<word.endIndex, in: view.text)
      let start = try #require(
        view.position(from: view.beginningOfDocument, offset: range.location))
      let end = try #require(view.position(from: start, offset: range.length))
      let place = view.firstRect(for: try #require(view.textRange(from: start, to: end)))
      #expect(view.bounds.insetBy(dx: -1, dy: -1).contains(place), "\(word) at \(place)")
      #expect(place.minY > last.minY - 1 && place != last, "\(word) at \(place)")
      last = place
    }
  }

  @Test func copiesAWideTableWithTabs() async throws {
    let window = try shown(
      Selectable(text: wide, was: CGSize(width: 264, height: 0)))
    let view = try await selecting(window)
    view.selectAll(nil)
    let copied = try #require(view.wordsToCopy)
    #expect(copied.contains("From the station\t5 minutes on foot\t10 minutes by bus"))
  }

  @Test func keepsWhatIsSelectedWhileTheThreadChanges() async throws {
    let setting = Setting()
    let window = try shown(Selectable(text: "两双靴子 and a cot", setting: setting))
    let view = try await selecting(window)
    let first = NSRange(location: 0, length: 4)
    view.selectedRange = first
    setting.redraws += 1
    try await Task.sleep(for: .milliseconds(300))
    #expect(view.selectedRange == first)
  }

  @Test(arguments: [true, false]) func liftsWithItsOptionsAndTextToSelect(mine: Bool) async throws {
    let lifting = Lifting()
    let window = try shown(
      Lift(message: Message(text: "Boots and a cot"), mine: mine, lifting: lifting))
    let view = try await selecting(window)
    try await until("It's lifted") { lifting.isLifted }
    #expect(view.text == "Boots and a cot")
    #expect(!view.isEditable)
    #expect(window.button("Reply in thread") != nil)
    #expect(window.button("Copy") != nil)

    try window.press("Close")
    try await until("It's put back") { lifting.isDone }
    #expect(lifting.opened == 0)
  }

  @Test func repliesOnceItIsPutBack() async throws {
    let lifting = Lifting()
    let window = try shown(Lift(message: Message(text: "Boots"), mine: false, lifting: lifting))
    try await until("It's lifted") { lifting.isLifted }
    try window.press("Reply in thread")
    try await until("The thread opens") { lifting.opened == 1 }
    #expect(lifting.isDone)
  }

  @Test func offersOnlyWhatTheMessageAllows() async throws {
    let lifting = Lifting()
    let window = try shown(
      Lift(message: Message(text: "Boots"), mine: false, lifting: lifting, opens: false))
    try await until("It's lifted") { lifting.isLifted }
    #expect(window.button("Copy") != nil)
    #expect(window.button("Reply in thread") == nil)
  }

  @Test func scrollsAMessageTallerThanTheScreen() async throws {
    let lifting = Lifting()
    let text = (1...80).map { "Line \($0)" }.joined(separator: "\n")
    let window = try shown(Lift(message: Message(text: text), mine: true, lifting: lifting))
    let view = try await selecting(window)
    try await until("It's lifted") { lifting.isLifted }
    let scroll = try #require(
      sequence(first: view as UIView, next: \.superview).dropFirst()
        .compactMap { $0 as? UIScrollView }.first)
    try await until("It has its size") { scroll.contentSize.height > scroll.bounds.height }
    #expect(scroll.bounds.height < window.bounds.height)
    #expect(view.bounds.height > window.bounds.height)
    #expect(window.button("Show all") == nil)
  }

  @Test func comesUpInPlaceWithoutSliding() async throws {
    let lifting = Lifting()
    let window = try shown(
      Raising(
        lifting: lifting, lift: Lift(message: Message(text: "Boots"), mine: true, lifting: lifting))
    )
    try await until("The thread shows") {
      window.rootViewController?.children.first?.viewIfLoaded?.window != nil
    }
    lifting.isRaised = true
    try await until("It's above the thread") {
      window.rootViewController?.presentedViewController != nil
    }
    let above = try #require(window.rootViewController?.presentedViewController)
    #expect(!above.isBeingPresented)
    #expect(above.transitionCoordinator == nil)
    #expect(above.view.convert(above.view.bounds, to: window) == window.bounds)

    lifting.isRaised = false
    try await until("It's gone") { window.rootViewController?.presentedViewController == nil }
  }
}
