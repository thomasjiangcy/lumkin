import SwiftUI

private struct Nooks: View {
  var nooks = manyNooks

  @State private var shelf = FileShelf(source: .bundled)

  var body: some View {
    ReadingWindow(
      main: Conversation(items: nookTalk, writing: Writing(draft: .constant(""))), side: nil,
      opened: nil, connection: .connected, lumkin: "lumkin.example.com", nooks: nooks,
      open: { _ in }, close: {}
    )
    .environment(shelf)
  }
}

private struct Listed: View {
  let nooks: [Nook]

  var body: some View {
    NooksList(nooks: nooks) { _ in }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(.bg)
  }
}

private let lost = UUID().uuidString
private let unreachable = ServerAddress("http://localhost:1").map {
  NookPage(lost, at: $0.url.appending(path: "nooks/\(lost)"))
}

private struct Opened: View {
  let nook: Nook
  let page: NookPage?

  var body: some View {
    if let page { NookScreen(name: nook.name, scene: nook.scene, page: page) }
  }
}

let nooks = [
  Case("Nooks/in-a-thread", Nooks()),
  Case("Nooks/many", Listed(nooks: manyNooks)),
  Case("Nooks/one", Listed(nooks: [manyNooks[1]])),
  Case("Nooks/none", Listed(nooks: [])),
  Case("Nooks/opening", NooksOpening()),
  Case(
    "Nooks/not-opened", settles: 5000,
    Opened(nook: manyNooks[0], page: unreachable)),
]
