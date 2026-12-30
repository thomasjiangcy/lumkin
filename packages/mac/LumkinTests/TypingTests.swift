import AppKit
import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Written {
  var draft = ""
  var isWorking = false
  var sent: [String] = []
  var stopped = 0
}

private struct Box: View {
  @Bindable var written: Written

  var body: some View {
    Dock(
      writing: Writing(
        draft: $written.draft, isWorking: written.isWorking,
        send: {
          written.sent.append(written.draft)
          written.draft = ""
        }, stop: { written.stopped += 1 }), label: "Write to Lumkin", isOffline: false,
      ground: .bg)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct TypingTests {
  private let written = Written()

  private func typing() async throws -> (NSWindow, TypingView) {
    let window = try shown(VStack { Box(written: written) })
    try await until("It's ready to type") { window.firstResponder is TypingView }
    return (window, try #require(window.firstResponder as? TypingView))
  }

  private func pressReturn(_ field: TypingView, _ flags: NSEvent.ModifierFlags = []) throws {
    field.keyDown(
      with: try #require(
        NSEvent.keyEvent(
          with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0,
          windowNumber: field.window?.windowNumber ?? 0, context: nil, characters: "\r",
          charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)))
  }

  @Test func sendsWithReturnAndGoesOnTyping() async throws {
    let (window, field) = try await typing()

    field.insertText("Boots", replacementRange: NSRange(location: NSNotFound, length: 0))
    try await until("The draft follows") { written.draft == "Boots" }
    try pressReturn(field)
    #expect(written.sent == ["Boots"])
    try await until("The box is empty") { field.string.isEmpty }
    #expect(window.firstResponder === field)
  }

  @Test(arguments: [NSEvent.ModifierFlags.shift, .option])
  func startsANewLine(with flags: NSEvent.ModifierFlags) async throws {
    let (_, field) = try await typing()
    let one = field.enclosingScrollView?.frame.height ?? 0

    field.insertText("Boots", replacementRange: NSRange(location: NSNotFound, length: 0))
    try pressReturn(field, flags)
    try await until("There is a new line") { written.draft == "Boots\n" }
    #expect(written.sent.isEmpty)
    try await until("The box grows") { field.enclosingScrollView?.frame.height ?? 0 > one + 10 }
  }

  @Test func finishesAWordBeforeSending() async throws {
    let (_, field) = try await typing()

    field.setMarkedText(
      "ni hao", selectedRange: NSRange(location: 6, length: 0),
      replacementRange: NSRange(location: NSNotFound, length: 0))
    #expect(field.hasMarkedText())
    field.insertNewline(nil)
    #expect(written.sent.isEmpty)
    field.insertText("你好", replacementRange: NSRange(location: NSNotFound, length: 0))
    try await until("The draft follows") { written.draft == "你好" }
    try pressReturn(field)
    #expect(written.sent == ["你好"])
  }

  @Test func startsAfreshAfterSendingAnUnfinishedWord() async throws {
    let (window, field) = try await typing()

    field.setMarkedText(
      "ni hao", selectedRange: NSRange(location: 6, length: 0),
      replacementRange: NSRange(location: NSNotFound, length: 0))
    try await until("The draft follows") { written.draft == "ni hao" }
    try await until("There is something to send") {
      window.button("Send")?.isAccessibilityEnabled?() == true
    }
    try window.press("Send")
    try await until("The box is empty") { field.string.isEmpty }
    #expect(!field.hasMarkedText())
    #expect(field.undoManager?.canUndo == false)
  }

  @Test func undoesOnlyWhatWasTypedHere() async throws {
    let (_, field) = try await typing()
    let (_, other) = try await typing()

    field.insertText("Boots", replacementRange: NSRange(location: NSNotFound, length: 0))
    #expect(field.undoManager?.canUndo == true)
    #expect(other.undoManager?.canUndo == false)
  }

  @Test func sendsNothingWhenThereIsNothing() async throws {
    let (_, field) = try await typing()

    field.insertText("  ", replacementRange: NSRange(location: NSNotFound, length: 0))
    try pressReturn(field)
    #expect(written.sent.isEmpty)
  }

  @Test func growsToSevenLinesAndThenScrolls() async throws {
    let (_, field) = try await typing()
    let height = { field.enclosingScrollView?.frame.height ?? 0 }
    let one = height()

    written.draft = Array(repeating: "Milk", count: 7).joined(separator: "\n")
    try await until("The box grows") { height() > one * 6 }
    try await Task.sleep(for: .milliseconds(300))
    let seven = height()
    #expect(abs(field.frame.height - seven) < 3)
    written.draft = Array(repeating: "Milk", count: 40).joined(separator: "\n")
    try await until("The text shows") { field.string == written.draft }
    try await Task.sleep(for: .milliseconds(200))
    #expect(height() == seven)
    let shownTo = field.enclosingScrollView?.documentVisibleRect.maxY ?? 0
    #expect(field.frame.height - shownTo < 3)
    #expect(field.frame.height > seven * 3)
  }

  @Test func offersStopWhileLumkinWorks() async throws {
    written.isWorking = true
    let (window, _) = try await typing()

    try window.press("Stop")
    #expect(written.stopped == 1)
  }
}
