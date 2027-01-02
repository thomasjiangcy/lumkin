import SwiftUI
import Testing

@testable import Lumkin

@Observable private final class Turn {
  var isWorking = false
}

private struct Waiting: View {
  let turn: Turn
  let still: Bool

  var body: some View {
    Avatar(working: turn.isWorking)
      .environment(FileShelf(source: .lumkin(.nowhere, kept: .some())))
      .environment(\._accessibilityReduceMotion, still)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct AvatarTests {
  @Test func swaysWhenWorkStartsWhileItIsOnScreen() async throws {
    let turn = Turn()
    let window = try shown(Waiting(turn: turn, still: false))
    try await Task.sleep(for: .seconds(1))

    turn.isWorking = true

    #expect(try await window.looks(over: .seconds(.sway)) > 10)
  }

  @Test func swaysWhenItAppearsDuringWork() async throws {
    let turn = Turn()
    turn.isWorking = true
    let window = try shown(Waiting(turn: turn, still: false))

    #expect(try await window.looks(over: .seconds(.sway)) > 10)
  }

  @Test func settlesWhenWorkEnds() async throws {
    let turn = Turn()
    let window = try shown(Waiting(turn: turn, still: false))
    try await Task.sleep(for: .seconds(1))
    let rest = try window.look()
    turn.isWorking = true
    try await Task.sleep(for: .seconds(.sway * 1.2))
    #expect(try window.look() != rest)

    turn.isWorking = false
    try await Task.sleep(for: .seconds(.sway))

    #expect(try await window.looks(over: .milliseconds(300)) == 1)
    #expect(try window.look().furthest(from: rest) <= 1)
  }

  @Test func staysStillWithLessMotion() async throws {
    let turn = Turn()
    let window = try shown(Waiting(turn: turn, still: true))
    try await Task.sleep(for: .seconds(1))

    turn.isWorking = true

    #expect(try await window.looks(over: .seconds(.sway)) == 1)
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
    let format = UIGraphicsImageRendererFormat()
    format.preferredRange = .standard
    let picture = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
      drawHierarchy(in: bounds, afterScreenUpdates: false)
    }
    return try #require(picture.cgImage?.dataProvider?.data) as Data
  }
}

extension Data {
  fileprivate func furthest(from other: Data) -> Int {
    guard count == other.count else { return .max }

    return zip(self, other).reduce(0) { Swift.max($0, abs(Int($1.0) - Int($1.1))) }
  }
}
