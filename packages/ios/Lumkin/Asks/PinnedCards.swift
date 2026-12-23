import SwiftUI

struct PinnedCards: View {
  let cards: [OpenCard]
  let open: (OpenCard) -> Void

  @Environment(\.dynamicTypeSize) private var textSize
  @State private var height: CGFloat = 0
  @ScaledMetric(relativeTo: .body) private var row = 48

  var body: some View {
    ScrollView {
      VStack(spacing: 0) {
        ForEach(cards) { card in
          if card.id != cards.first?.id { Rectangle().fill(.line).frame(height: 1) }
          PinnedCard(card: card) { open(card) }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel("Waiting for you")
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(height: min(height, row * (textSize.isAccessibilitySize ? 2 : 3.5)))
    .clipShape(.rect(cornerRadius: .cornerCard))
    .background {
      RoundedRectangle(cornerRadius: .cornerCard).fill(.paper).strokeBorder(.hairline)
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }
}

private struct PinnedCard: View {
  let card: OpenCard
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: .space12) {
        CardMark(mark: card.mark, size: 32)
        Text(card.title)
          .font(.lumkinLabel)
          .fontWeight(.medium)
          .foregroundStyle(.ink)
          .multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
        Icon(image: .chevronRight, size: 16).foregroundStyle(.ink3)
      }
      .padding(.vertical, .space8)
      .padding(.leading, .space12)
      .padding(.trailing, .space16)
      .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
  }
}

struct CardMark: View {
  let mark: OpenCard.Mark

  @ScaledMetric private var size: CGFloat

  init(mark: OpenCard.Mark, size: CGFloat) {
    self.mark = mark
    _size = ScaledMetric(wrappedValue: size)
  }

  var body: some View {
    Image(image)
      .resizable()
      .scaledToFit()
      .foregroundStyle(.ink)
      .frame(width: size * 0.64, height: size * 0.64)
      .frame(width: size, height: size)
      .background {
        RoundedRectangle(cornerRadius: .cornerControl).fill(.surface).strokeBorder(.line)
      }
      .accessibilityHidden(true)
  }

  private var image: ImageResource {
    switch mark {
    case .flame: .flame
    case .openai: .openai
    case .anthropic: .anthropic
    case .google: .google
    case .telegram: .telegram
    case .parallel: .parallel
    case .audioLines: .audioLines
    case .hardDrive: .hardDrive
    case .laptop: .laptop
    case .monitorSmartphone: .monitorSmartphone
    case .pcCase: .pcCase
    case .smartphone: .smartphone
    case .tablet: .tablet
    case .tabletSmartphone: .tabletSmartphone
    case .userPlus: .userPlus
    }
  }
}
