import SwiftUI

struct NooksButton: View {
  let nooks: [Nook]
  @Binding var isOpen: Bool
  let open: (NookPlace) -> Void

  var body: some View {
    Button {
      isOpen.toggle()
    } label: {
      Icon(image: .armchair, size: 18)
    }
    .accessibilityLabel(.Words.nooksTitle)
    .help(Text(.Words.nooksTitle))
    .popover(isPresented: $isOpen, arrowEdge: .bottom) {
      NooksList(nooks: nooks) {
        isOpen = false
        open(.nook(id: $0.id, name: $0.name))
      }
    }
  }
}

struct NooksList: View {
  let nooks: [Nook]
  let open: (Nook) -> Void

  @State private var height: CGFloat = 0

  var body: some View {
    ScrollView {
      Group {
        if nooks.isEmpty {
          Text(.Words.nooksNone).font(.lumkinBody).foregroundStyle(.ink2)
        } else {
          NooksGrid(nooks: nooks, open: open)
        }
      }
      .frame(maxWidth: .infinity)
      .padding(.space20)
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(width: 360, height: min(height, 480))
    .presentationBackground(.bg)
  }
}
