import SwiftUI

struct SampleScreen: View {
  let main: Conversation
  var side: Conversation?
  var opened: String?
  var update: (() -> Void)?

  @State private var shelf = FileShelf(source: .bundled)

  var body: some View {
    ReadingWindow(
      main: main, side: side, opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      nooks: update == nil ? [] : manyNooks, update: update,
      open: { _ in }, close: {}
    )
    .environment(shelf)
  }
}
