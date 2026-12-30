import SwiftUI
import Testing

@testable import Lumkin

private final class Thing: Identifiable {}

@Observable private final class Holder { var open: Thing? }

private struct Sheeted: View {
  @Bindable var holder: Holder
  let isEmptied: Bool

  var body: some View {
    Color.clear.sheet(item: $holder.open) { thing in
      if isEmptied {
        Color.clear.task { _ = thing.id }.modifier(SizedSheet(height: 300))
      } else {
        Color.clear.task { _ = thing.id }
      }
    }
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ClosedSheetTests {
  private func closing(_ holder: Holder, in window: NSWindow) async throws -> () -> Bool {
    let thing = Thing()

    holder.open = thing
    try await until("It opens") { window.isShowingSheet }
    try await Task.sleep(for: .milliseconds(300))
    holder.open = nil
    try await until("It closes") { !window.isShowingSheet }
    return { [weak thing] in thing == nil }
  }

  @Test func letsGoOfWhatEachSheetShowed() async throws {
    let holder = Holder()
    let window = try shown(Sheeted(holder: holder, isEmptied: true))

    for _ in 0..<5 {
      let isGone = try await closing(holder, in: window)
      try await until("It's let go") { isGone() }
    }
  }

  @Test func macOSStillKeepsClosedSheets() async throws {
    let holder = Holder()
    let window = try shown(Sheeted(holder: holder, isEmptied: false))
    let isGone = try await closing(holder, in: window)

    try await Task.sleep(for: .seconds(1))
    #expect(!isGone(), "macOS lets go by itself now, so EmptiesClosedSheets can go")
  }
}
