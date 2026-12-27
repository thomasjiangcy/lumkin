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

@Observable private final class Setting {
  var redraws = 0
  var isDone = false
}

private struct Selectable: View {
  let text: String
  let setting: Setting
  var was: CGSize?

  var body: some View {
    let redraws = setting.redraws
    SelectableText(words: .said(text), color: .ink, was: was) {
      setting.isDone = redraws >= 0
    }
  }
}

@Observable private final class Selected {
  var isSelecting = false
  var opened = 0
  var toggled = 0
}

private struct Talk: View {
  let text: String
  let mine: Bool
  let selected: Selected

  var body: some View {
    Bubble(
      message: Message(text: text), mine: mine, last: true, selected: false,
      open: { selected.opened += 1 }, isSelecting: selected.isSelecting,
      select: { selected.isSelecting = $0 },
      toggle: { _, change in
        selected.toggled += 1
        change()
      }
    )
    .frame(width: 280)
  }
}

extension UIView {
  fileprivate var selecting: UITextView? {
    self as? UITextView ?? subviews.lazy.compactMap(\.selecting).first
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct SelectingTests {
  private func selecting(_ window: UIWindow) async throws -> SelectingView {
    try await until("Something is selected") { (window.selecting?.selectedRange.length ?? 0) > 0 }
    return try #require(window.selecting as? SelectingView)
  }

  @Test func showsWhatWasSaidWithoutItsMarks() async throws {
    let window = try shown(Selectable(text: reply, setting: Setting()))
    let view = try await selecting(window)
    #expect(
      view.text
        == "In short\n\nBoth fit four.\n\n1. Book\n• a cot\n\nA\tB\n1\t2\n\n./backup.sh\n\nThe Prince is closer."
    )
    #expect(view.selectedRange.length == view.text.utf16.count)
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
      rootView: SelectableText(words: .said(text), color: .ink, was: said) {}
    ).sizeThatFits(in: room)

    #expect(abs(said.height - selectable.height) < 2, "\(said.height) and \(selectable.height)")
  }

  @Test(arguments: [reply, wide]) func showsEveryWord(text: String) async throws {
    let room = CGSize(width: 264, height: CGFloat.greatestFiniteMagnitude)
    let said = UIHostingController(rootView: Said(text: text)).sizeThatFits(in: room)
    let window = try shown(
      Selectable(text: text, setting: Setting(), was: said).frame(width: said.width))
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
      Selectable(text: wide, setting: Setting(), was: CGSize(width: 264, height: 0)))
    let view = try await selecting(window)
    let copied = try #require(view.wordsToCopy)
    #expect(copied.contains("From the station\t5 minutes on foot\t10 minutes by bus"))
  }

  @Test func startsAtTheWordThatWasPressed() async throws {
    let window = try shown(Selectable(text: reply, setting: Setting()))
    let view = try await selecting(window)

    func selected(at word: String, after: Bool = false) throws -> String? {
      let place = (view.text as NSString).range(of: word)
      let offset = after ? NSMaxRange(place) : place.location + 1
      let position = try #require(view.position(from: view.beginningOfDocument, offset: offset))
      let spot = view.convert(view.caretRect(for: position), to: nil)
      view.press = CGPoint(x: spot.midX + (after ? 60 : 0), y: spot.midY)
      return view.pressedWord.flatMap(view.text(in:))
    }

    #expect(try selected(at: "four") == "four")
    #expect(try selected(at: "Prince") == "Prince")
    #expect(try selected(at: "closer.", after: true) == "closer")
  }

  @Test func keepsWhatIsSelectedAndEndsWhenNothingIs() async throws {
    let setting = Setting()
    let window = try shown(Selectable(text: "两双靴子 and a cot", setting: setting))
    let view = try await selecting(window)
    let first = NSRange(location: 0, length: 4)
    view.selectedRange = first
    setting.redraws += 1
    try await Task.sleep(for: .milliseconds(600))
    #expect(view.selectedRange == first)
    #expect(!setting.isDone)

    view.selectedRange = NSRange(location: 0, length: 0)
    try await until("It's done") { setting.isDone }
  }

  @Test(arguments: [true, false]) func selectsInTheMessageItself(mine: Bool) async throws {
    let selected = Selected()
    let window = try shown(Talk(text: "Boots and a cot", mine: mine, selected: selected))
    try await until("The message shows") { window.says("Boots and a cot") }
    #expect(window.selecting == nil)
    selected.isSelecting = true
    let view = try await selecting(window)
    #expect(view.text == "Boots and a cot")
    #expect(selected.toggled == 0)

    #expect(view.accessibilityPerformEscape())
    try await until("It's a message again") { window.selecting == nil }
    #expect(!selected.isSelecting)
    #expect(selected.opened == 0)
  }

  @Test func unfoldsALongMessageAndStopsWhenItIsFolded() async throws {
    let selected = Selected()
    let text = (1...30).map { "Line \($0)" }.joined(separator: "\n")
    let window = try shown(Talk(text: text, mine: true, selected: selected))
    try await until("It's folded") { window.button("Show all") != nil }
    selected.isSelecting = true
    _ = try await selecting(window)
    try await until("It's unfolded") { window.button("Show less") != nil }
    #expect(selected.toggled == 1)
    try window.press("Show less")
    try await until("It's folded") { window.button("Show all") != nil }
    #expect(!selected.isSelecting)
    #expect(window.selecting == nil)
  }
}
