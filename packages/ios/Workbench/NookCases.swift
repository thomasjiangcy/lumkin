import SwiftUI

private struct Nooks: View {
  let nooks: [Nook]
  @State private var openNooks: OpenNooks

  init(nooks: [Nook] = manyNooks, openNooks: OpenNooks = OpenNooks()) {
    self.nooks = nooks
    _openNooks = State(initialValue: openNooks)
  }

  var body: some View {
    ReadingScreen(
      main: Conversation(items: nookTalk, writing: Writing(draft: .constant(""))), side: nil,
      opened: nil, connection: .connected, lumkin: "lumkin.example.com", nooks: nooks,
      openNooks: openNooks, signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}

let nooks = [
  Case("Nooks/in-a-thread", Nooks()),
  Case("Nooks/many", Nooks(openNooks: OpenNooks([.list]))),
  Case("Nooks/one", Nooks(nooks: [manyNooks[1]], openNooks: OpenNooks([.list]))),
  Case("Nooks/none", Nooks(nooks: [], openNooks: OpenNooks([.list]))),
  Case("Nooks/opening", NooksOpening()),
  Case("Nooks/not-opened", Nooks(openNooks: OpenNooks([.list, .nook(id: "1", name: "Recipes")]))),
]
