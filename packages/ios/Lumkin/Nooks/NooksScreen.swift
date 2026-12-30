import SwiftUI

struct NooksScreen: View {
  let nooks: [Nook]

  @Environment(OpenNooks.self) private var openNooks: OpenNooks?

  var body: some View {
    ScrollView {
      NooksGrid(nooks: nooks) { openNooks?.open(.nook(id: $0.id, name: $0.name)) }
        .frame(maxWidth: 704)
        .frame(maxWidth: .infinity)
        .padding(.space20)
    }
    .overlay(alignment: .top) {
      if nooks.isEmpty {
        Text(.Words.nooksNone)
          .font(.lumkinLead)
          .foregroundStyle(.ink2)
          .padding(.space20)
      }
    }
    .background { Rectangle().fill(.bg).ignoresSafeArea() }
    .titled(String(words: .Words.nooksTitle))
  }
}

extension View {
  func titled(_ title: String) -> some View {
    navigationTitle(title)
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .principal) {
          Text(title)
            .font(.lumkinLabel)
            .fontWeight(.semibold)
            .foregroundStyle(.ink)
            .lineLimit(1)
            .accessibilityAddTraits(.isHeader)
        }
      }
  }
}
