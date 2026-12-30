import SwiftUI
import Testing

@testable import Lumkin

@MainActor struct DraftTests {
  @Test func handingOverADraftDoesNotReadIt() {
    var reads = 0
    let draft = {
      Binding {
        reads += 1
        return "Boots"
      } set: { (_: String) in
      }
    }

    let typed = Writing(draft: draft()).typed
    #expect(reads == 0)
    #expect(typed.draft.wrappedValue == "Boots")
  }
}
