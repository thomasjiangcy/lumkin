import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct SheetWidthTests {
  @Test func usesTheWholeWidthUnlessItReachesTheClock() async throws {
    let window = try shown(
      CloseButton {}.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        .modifier(FillsWidth()))
    window.rootViewController?.additionalSafeAreaInsets.right = 76
    @MainActor func room() -> CGFloat {
      window.frame.maxX - (window.button("Close")?.accessibilityFrame.maxX ?? 0)
    }

    try await until("Close keeps clear of the clock") { (76..<96).contains(room()) }
    window.frame.origin.y = window.frame.height / 2
    try await until("Close moves to the edge") { (0..<20).contains(room()) }
    window.frame.origin.y = 0
    try await until("Close keeps clear again") { (76..<96).contains(room()) }
  }
}
