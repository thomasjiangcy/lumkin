import AppKit
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Asked {
  var isOpen = true
  var height: CGFloat = 300
}

private struct Asking: View {
  @Bindable var asked: Asked

  var body: some View {
    Color.clear.sheet(isPresented: $asked.isOpen) {
      CloseButton { asked.isOpen = false }.modifier(SizedSheet(height: asked.height))
    }
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct SheetTests {
  @Test func fitsItsWordsAndItsWindow() async throws {
    let asked = Asked()
    let window = try shown(Asking(asked: asked))
    func height() -> CGFloat? { window.attachedSheet?.frame.height }

    try await until("It fits its words") { height() == 300 }
    asked.height = 420
    try await until("It grows with them") { height() == 420 }
    window.setContentSize(CGSize(width: 480, height: 300))
    try await until("It stays inside a small window") { height().map { $0 < 300 } == true }
    let sheet = try #require(window.attachedSheet)
    #expect(window.frame.contains(sheet.frame))
    window.setContentSize(CGSize(width: 480, height: 800))
    try await until("It fits its words again") { height() == 420 }
  }

  @Test func closesWithEscape() async throws {
    let asked = Asked()
    let window = try shown(Asking(asked: asked))

    try await until("It opens") { window.attachedSheet != nil }
    let sheet = try #require(window.attachedSheet)
    let escape = try #require(
      NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
        windowNumber: sheet.windowNumber, context: nil, characters: "\u{1b}",
        charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
    try await until("It closes") {
      _ = sheet.performKeyEquivalent(with: escape)
      return !asked.isOpen
    }
  }
}
