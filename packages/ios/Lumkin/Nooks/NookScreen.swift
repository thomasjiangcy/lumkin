import SwiftUI

struct NookScreen: View {
  let name: String
  let scene: String?

  @Environment(\.dismiss) private var dismiss
  @State private var page: NookPage

  init(name: String, scene: String?, page: @autoclosure @escaping () -> NookPage) {
    self.name = name
    self.scene = scene
    _page = State(wrappedValue: page())
  }

  var body: some View {
    NookView(page: page, scene: scene)
      .titled(name)
      .navigationBarBackButtonHidden(page.isInside)
      .toolbar {
        if page.isInside {
          ToolbarItem(placement: .topBarLeading) {
            Button(.Words.nookPageBack, systemImage: "chevron.backward", action: page.back)
          }
        }
      }
      .onChange(of: page.hasLeft) { dismiss() }
  }
}
