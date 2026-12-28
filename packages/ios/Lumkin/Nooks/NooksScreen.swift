import SwiftUI

struct NooksScreen: View {
  let nooks: [Nook]

  @Environment(OpenNooks.self) private var openNooks: OpenNooks?
  @ScaledMetric(relativeTo: .subheadline) private var narrowest = 136

  var body: some View {
    ScrollView {
      LazyVGrid(
        columns: [GridItem(.adaptive(minimum: narrowest), spacing: .space16, alignment: .top)],
        spacing: .space32
      ) {
        ForEach(nooks) { nook in
          Button {
            openNooks?.open(.nook(id: nook.id, name: nook.name))
          } label: {
            VStack(spacing: .space12) {
              Image(nook.drawing)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: 144)
                .accessibilityHidden(true)
              Text(nook.name)
                .font(.lumkinLabel)
                .fontWeight(.medium)
                .lineLimit(3)
                .foregroundStyle(.ink)
                .multilineTextAlignment(.center)
              if let sharer = nook.sharedBy {
                Text(sharer.name.map { .Words.nooksFrom(name: $0) } ?? .Words.nooksShared)
                  .font(.lumkinSmall)
                  .foregroundStyle(.ink2)
                  .multilineTextAlignment(.center)
                  .padding(.top, -.space8)
              }
            }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
          }
          .buttonStyle(Pressed())
        }
      }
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

private struct Pressed: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.press, value: configuration.isPressed)
  }
}
