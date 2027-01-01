import SwiftUI

struct SampleScreen: View {
  let main: Conversation
  var side: Conversation?
  var opened: String?

  @State private var shelf = FileShelf(source: .bundled)

  var body: some View {
    ReadingWindow(
      main: main, side: side, opened: opened, connection: .connected, lumkin: "lumkin.example.com",

      open: { _ in }, close: {}
    )
    .environment(shelf)
  }
}
