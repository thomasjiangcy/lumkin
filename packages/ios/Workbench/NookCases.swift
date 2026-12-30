import SwiftUI

private let many = [
  Nook(id: "1", name: "Recipes", scene: "reading"),
  Nook(id: "2", name: "Balcony plants", scene: "watering"),
  Nook(id: "3", name: "Who has our things", scene: "keys"),
  Nook(id: "4", name: "Piano, stretching and reading, every day of the week", scene: "music"),
  Nook(id: "5", name: "Karuizawa", scene: "photos", sharedBy: .init(name: "Noor")),
  Nook(id: "6", name: "Camping", scene: "stars"),
  Nook(id: "7", name: "Headaches", scene: "resting"),
]

private func told(_ state: String, _ text: String) -> ThreadItem {
  ThreadItem(
    id: state,
    kind: .lumkin(
      Message(
        from: state == "asking" ? "Recipes" : nil, text: text,
        nook: state == "published"
          ? ThreadEvent.AboutNook(id: "1", name: "Recipes", state: state) : nil, at: .now)))
}

private struct Nooks: View {
  let nooks: [Nook]
  private let items: [ThreadItem] = [
    you("1", "Can you make one place for the recipes we cook?"),
    told("asking", "Should it start with the ones you've sent me before?"),
    you("2", "Yes please."),
    told("published", "It's ready, with your six recipes in it."),
  ]
  @State private var openNooks: OpenNooks

  init(nooks: [Nook] = many, openNooks: OpenNooks = OpenNooks()) {
    self.nooks = nooks
    _openNooks = State(initialValue: openNooks)
  }

  var body: some View {
    ReadingScreen(
      main: Conversation(items: items, writing: Writing(draft: .constant(""))), side: nil,
      opened: nil, connection: .connected, lumkin: "lumkin.example.com", nooks: nooks,
      openNooks: openNooks, signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}

private struct Opening: View {
  var body: some View {
    ScrollView {
      LazyVGrid(columns: [GridItem(), GridItem()], spacing: .space24) {
        ForEach(many) { NookPlaying(play: Nook.play(of: $0.scene)) }
      }
      .padding(.space20)
    }
    .background { Rectangle().fill(.bg).ignoresSafeArea() }
  }
}

let nooks = [
  Case("Nooks/in-a-thread", Nooks()),
  Case("Nooks/many", Nooks(openNooks: OpenNooks([.list]))),
  Case("Nooks/one", Nooks(nooks: [many[1]], openNooks: OpenNooks([.list]))),
  Case("Nooks/none", Nooks(nooks: [], openNooks: OpenNooks([.list]))),
  Case("Nooks/opening", Opening()),
  Case("Nooks/not-opened", Nooks(openNooks: OpenNooks([.list, .nook(id: "1", name: "Recipes")]))),
]
