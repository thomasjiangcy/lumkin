import SwiftUI
import Synchronization
import Testing

@testable import Lumkin

nonisolated private final class Measured: Sendable {
  private let texts = Atomic(0)

  func add() { texts.add(1, ordering: .relaxed) }

  func take() -> Int { texts.exchange(0, ordering: .relaxed) }
}

nonisolated private struct Measuring: TextRenderer {
  let measured: Measured

  func draw(layout: Text.Layout, in context: inout GraphicsContext) {
    for line in layout { context.draw(line) }
  }

  func sizeThatFits(proposal: ProposedViewSize, text: TextProxy) -> CGSize {
    measured.add()
    return text.sizeThatFits(proposal)
  }
}

@Observable private final class LongChat {
  var items = (0..<40).flatMap { turn in
    [
      ThreadItem(id: "you \(turn)", kind: .you(Message(text: "And what about \(turn)?"))),
      ThreadItem(id: "lumkin \(turn)", kind: .lumkin(Message(text: "It leaves at nine."))),
    ]
  }
  let recorder = Recorder(.recording, levels: [0.5], length: 7)
  let talking = Talking()
}

private struct Chatting: View {
  let chat: LongChat
  let shelf: FileShelf
  let measured: Measured
  let still: Bool

  var body: some View {
    let writing = Writing(draft: .constant(""), recorder: chat.recorder, talking: chat.talking)

    ConversationScreen(conversation: Conversation(items: chat.items, writing: writing))
      .textRenderer(Measuring(measured: measured))
      .safeAreaBar(edge: .bottom, spacing: 0) {
        Dock(writing: writing, label: "Write to Lumkin", isOffline: false, ground: .bg)
      }
      .environment(shelf)
      .environment(\._accessibilityReduceMotion, still)
  }
}

private final class Stage {
  let chat = LongChat()
  let scroll: UIScrollView
  private let window: UIWindow
  private let measured = Measured()
  private var watched: [NSKeyValueObservation] = []
  private var moves = 0

  init(still: Bool = false) async throws {
    let window = try shown(
      Chatting(
        chat: chat, shelf: FileShelf(source: .lumkin(.nowhere, kept: .some())), measured: measured,
        still: still))
    self.window = window
    try await until("The chat shows") { window.chat != nil }
    scroll = try #require(window.chat)
    watched = [
      scroll.observe(\.contentOffset, options: [.old, .new]) { [weak self] _, change in
        let moved = change.oldValue != change.newValue
        MainActor.assumeIsolated { if moved { self?.moves += 1 } }
      }
    ]
    try await Task.sleep(for: .seconds(1))
    try #require(measured.take() >= chat.items.count)
  }

  var isScrolledAway: Bool { window.button("Jump to latest") != nil }

  func work(during change: () async throws -> Void) async throws -> (texts: Int, moves: Int) {
    _ = measured.take()
    moves = 0
    try await change()
    try await Task.sleep(for: .seconds(.arrive * 2))
    return (measured.take(), moves)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct StutterTests {
  @Test func recordingLeavesTheChatAsItIs() async throws {
    let stage = try await Stage()
    let talking = stage.chat.talking

    let holding = try await stage.work {
      talking.press()
      talking.hold()
    }
    #expect(talking.bubbleHeight > 0)
    #expect(holding == (0, 0))

    let sliding = try await stage.work {
      for step in 1...10 {
        talking.slide(by: CGSize(width: -8 * step, height: 0))
        try await Task.sleep(for: .milliseconds(16))
      }
      talking.slide(by: CGSize(width: 0, height: -Talking.toHandsFree))
    }
    #expect(talking.phase == .handsFree)
    #expect(sliding == (0, 0))
  }

  @Test func scrollingLeavesTheMessagesAsTheyAre() async throws {
    let stage = try await Stage(still: true)
    let end = stage.scroll.contentOffset.y

    let scrolling = try await stage.work {
      for step in 1...20 {
        stage.scroll.contentOffset.y = end * (1 - CGFloat(step) / 20)
        try await Task.sleep(for: .milliseconds(16))
      }
    }
    #expect(stage.isScrolledAway)
    #expect(scrolling.moves >= 20)
    #expect(scrolling.texts == 0)
  }

  @Test func aNewMessageLeavesTheOthersAsTheyAre() async throws {
    let stage = try await Stage()

    let arriving = try await stage.work {
      stage.chat.items.append(
        ThreadItem(id: "new", kind: .lumkin(Message(text: "It gets in at ten."))))
    }
    #expect(arriving.moves > 0)
    #expect((1...5).contains(arriving.texts))
  }
}

extension UIView {
  fileprivate var chat: UIScrollView? {
    if let scroll = self as? UIScrollView, scroll.contentSize.height > scroll.bounds.height * 2 {
      return scroll
    }
    return subviews.lazy.compactMap(\.chat).first
  }
}
