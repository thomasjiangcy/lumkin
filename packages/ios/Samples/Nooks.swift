import SwiftUI

let manyNooks = [
  Nook(id: "1", name: "Recipes", scene: "reading"),
  Nook(id: "2", name: "Balcony plants", scene: "watering"),
  Nook(id: "3", name: "Who has our things", scene: "keys"),
  Nook(id: "4", name: "Piano, stretching and reading, every day of the week", scene: "music"),
  Nook(id: "5", name: "Karuizawa", scene: "photos", sharedBy: .init(name: "Noor")),
  Nook(id: "6", name: "Camping", scene: "stars"),
  Nook(id: "7", name: "Headaches", scene: "resting"),
]

let nookTalk: [ThreadItem] = [
  you("1", "Can you make one place for the recipes we cook?"),
  lumkin("asking", "Should it start with the ones you've sent me before?"),
  you("2", "Yes please."),
  lumkin(
    "ready",
    "[Recipes](https://lumkin.example.com/nooks/1) is ready, with your six recipes in it."),
]

struct NooksOpening: View {
  var body: some View {
    ScrollView {
      LazyVGrid(columns: [GridItem(), GridItem()], spacing: .space24) {
        ForEach(manyNooks) { NookPlaying(play: Nook.play(of: $0.scene)) }
      }
      .padding(.space20)
    }
    .background { Rectangle().fill(.bg).ignoresSafeArea() }
  }
}
