import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Turn {
  var isWorking = false
  var typed = ""
}

private struct Waiting: View {
  let turn: Turn
  var still = false

  var body: some View {
    Avatar(working: turn.isWorking, typed: turn.typed)
      .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
      .environment(\._accessibilityReduceMotion, still)
  }
}

private struct WaitingFlame: View {
  let turn: Turn

  var body: some View { SwayingFlame(working: turn.isWorking).frame(width: 40, height: 40) }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct AvatarTests {
  @Test func isNeverStillAtRest() async throws {
    let window = try shown(Waiting(turn: Turn()))
    try await Task.sleep(for: .seconds(1))

    for _ in 0..<6 { #expect(try await window.looks(over: .milliseconds(500)) > 1) }
  }

  @Test func looksDownAtWhatIsTypedAndUpToThink() async throws {
    let turn = Turn()
    let window = try shown(Waiting(turn: turn))
    try await Task.sleep(for: .seconds(1))

    turn.typed = "Book a table"
    try await Task.sleep(for: .seconds(1))
    let typing = try window.eyes()

    turn.typed = ""
    turn.isWorking = true
    try await Task.sleep(for: .seconds(1.5))
    let thinking = try window.eyes()

    #expect(typing - thinking > 1.5)
  }

  @Test func staysStillWithLessMotion() async throws {
    let turn = Turn()
    let window = try shown(Waiting(turn: turn, still: true))
    try await Task.sleep(for: .seconds(1))
    #expect(try await window.looks(over: .seconds(1)) == 1)

    turn.isWorking = true
    turn.typed = "Book a table"

    #expect(try await window.looks(over: .seconds(.sway)) == 1)
  }

  @Test func aFlameSwaysWhenWorkStartsAndSettlesWhenItEnds() async throws {
    let turn = Turn()
    let window = try shown(WaitingFlame(turn: turn))
    try await Task.sleep(for: .seconds(1))
    let rest = try window.look()

    turn.isWorking = true
    #expect(try await window.looks(over: .seconds(.sway)) > 10)

    turn.isWorking = false
    try await Task.sleep(for: .seconds(1))
    #expect(try await window.looks(over: .milliseconds(300)) == 1)
    #expect(try window.look().furthest(from: rest) <= 1)
  }
}

extension UIWindow {
  fileprivate func looks(over time: Duration) async throws -> Int {
    let end = ContinuousClock.now + time
    var seen: Set<Data> = []
    while ContinuousClock.now < end {
      seen.insert(try look())
      try await Task.sleep(for: .milliseconds(50))
    }
    return seen.count
  }

  fileprivate func look() throws -> Data {
    try #require(picture().dataProvider?.data) as Data
  }

  fileprivate func eyes() throws -> CGFloat {
    let picture = try picture()
    let pixels = try #require(picture.dataProvider?.data) as Data
    let scale = CGFloat(picture.width) / bounds.width
    let dark = (0..<picture.height).flatMap { row in
      let start = row * picture.bytesPerRow
      return stride(from: start, to: start + picture.width * 4, by: 4).filter { pixel in
        pixels[pixel..<pixel + 3].allSatisfy { $0 < 90 }
      }.map { _ in CGFloat(row) }
    }
    try #require(!dark.isEmpty)
    return dark.reduce(0, +) / CGFloat(dark.count) / scale
  }

  private func picture() throws -> CGImage {
    let format = UIGraphicsImageRendererFormat()
    format.preferredRange = .standard
    return try #require(
      UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
        drawHierarchy(in: bounds, afterScreenUpdates: false)
      }.cgImage)
  }
}

extension Data {
  fileprivate func furthest(from other: Data) -> Int {
    guard count == other.count else { return .max }

    return zip(self, other).reduce(0) { Swift.max($0, abs(Int($1.0) - Int($1.1))) }
  }
}
