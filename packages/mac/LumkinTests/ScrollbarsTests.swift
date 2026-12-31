import AppKit
import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized) struct ScrollbarsTests {
  @Test func areThinAndShowOnlyWhileScrolling() async throws {
    let window = try shown(ScrollView { Color.clear.frame(height: 2_000) })

    try await until("It can scroll") {
      window.all(NSScrollView.self).first?.verticalScroller != nil
    }
    let scroll = try #require(window.all(NSScrollView.self).first)
    #expect(scroll.scrollerStyle == .overlay)
    #expect(try #require(scroll.verticalScroller).rect(for: .knobSlot).width < 8)
  }

  @Test func stayWhenChosenToAlwaysShow() {
    #expect(Scrollbars.shown(whenChosen: "Always") == nil)
    #expect(Scrollbars.shown(whenChosen: "Automatic") == "WhenScrolling")
    #expect(Scrollbars.shown(whenChosen: nil) == "WhenScrolling")
  }
}
