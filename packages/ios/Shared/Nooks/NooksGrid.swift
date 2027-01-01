import SwiftUI

struct NooksGrid: View {
  let nooks: [Nook]
  let open: (Nook) -> Void

  @ScaledMetric(relativeTo: .subheadline) private var narrowest = 136

  var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: narrowest), spacing: .space16, alignment: .top)],
      spacing: .space32
    ) {
      ForEach(nooks) { nook in
        Button {
          open(nook)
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
  }
}

private struct Pressed: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.press, value: configuration.isPressed)
  }
}
