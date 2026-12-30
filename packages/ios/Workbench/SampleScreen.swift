import SwiftUI

struct SampleScreen: View {
  let main: Conversation
  var side: Conversation?
  var opened: String?

  var body: some View {
    ReadingScreen(
      main: main, side: side, opened: opened, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}
