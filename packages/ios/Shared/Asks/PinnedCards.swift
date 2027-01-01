import SwiftUI

struct PinnedCards: View {
  let cards: [OpenCard]
  let open: (OpenCard) -> Void

  var body: some View { PinnedRows(cards: cards, open: open).modifier(CardPaper()) }
}

struct CardPaper: ViewModifier {
  private let shape = RoundedRectangle(cornerRadius: .cornerCard)

  func body(content: Content) -> some View { content.clipShape(shape).background { paper } }

  private var paper: some View {
    shape.fill(.surface).fill(.edgeLight)
      .overlay { shape.fill(.surface).offset(y: 1) }
      .clipShape(shape)
      .overlay { shape.strokeBorder(.hairline) }
      .shadow(color: .edgeDark, radius: 0, y: 1)
      .shadow(color: .lift, radius: 2.5, y: 2)
  }
}

struct PinnedRows: View {
  let cards: [OpenCard]
  let open: (OpenCard) -> Void

  @Environment(\.dynamicTypeSize) private var textSize
  @Growing(relativeTo: .body) private var row = 48

  var body: some View {
    ScrollView {
      VStack(spacing: 0) {
        ForEach(cards) { card in
          if card.id != cards.first?.id { Rectangle().fill(.line).frame(height: 1) }
          PinnedCard(card: card) { open(card) }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(Text(.Words.cardsWaiting))
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxHeight: row * (textSize.isAccessibilitySize ? 2 : 3.5))
    .fixedSize(horizontal: false, vertical: true)
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }
}

private struct PinnedCard: View {
  let card: OpenCard
  let open: () -> Void

  var body: some View {
    if card.isWorking {
      row.accessibilityElement(children: .combine)
    } else {
      Button(action: open) { row }
        .buttonStyle(.quietPress)
        .background { if card.isProblem { Rectangle().fill(.dangerTint) } }
    }
  }

  private var row: some View {
    HStack(spacing: .space12) {
      CardMark(mark: card.mark, size: 32, isProblem: card.isProblem, isWorking: card.isWorking)
      Text(card.title)
        .font(.lumkinLabel)
        .fontWeight(.medium)
        .foregroundStyle(card.isProblem ? .danger : .ink)
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
      if !card.isWorking { Icon(image: .chevronRight, size: 16).foregroundStyle(.ink3) }
    }
    .padding(.vertical, .space8)
    .padding(.leading, .space12)
    .padding(.trailing, .space16)
    .contentShape(.rect)
  }
}

struct CardMark: View {
  let mark: OpenCard.Mark
  let isProblem: Bool
  let isWorking: Bool

  @Growing private var size: CGFloat
  @Growing private var badge = 16

  init(mark: OpenCard.Mark, size: CGFloat, isProblem: Bool = false, isWorking: Bool = false) {
    self.mark = mark
    self.isProblem = isProblem
    self.isWorking = isWorking
    _size = Growing(wrappedValue: size)
  }

  var body: some View {
    drawing
      .frame(width: size * 0.64, height: size * 0.64)
      .frame(width: size, height: size)
      .background {
        RoundedRectangle(cornerRadius: .cornerControl).fill(.surface).strokeBorder(.line)
      }
      .overlay(alignment: .bottomTrailing) {
        if isProblem {
          Text("!")
            .font(.lumkinNote)
            .fontWeight(.semibold)
            .foregroundStyle(.surface)
            .frame(width: badge, height: badge)
            .background(.danger, in: .circle)
            .background { Circle().inset(by: -2).fill(.dangerTint) }
            .offset(x: .space4, y: .space4)
        }
      }
      .accessibilityHidden(true)
  }

  @ViewBuilder private var drawing: some View {
    if isWorking {
      SwayingFlame(working: true)
    } else {
      Image(image).resizable().scaledToFit().foregroundStyle(.ink)
    }
  }

  private var image: ImageResource {
    switch mark {
    case .flame: .flame
    case .openai: .openai
    case .anthropic: .anthropic
    case .google: .google
    case .telegram: .telegram
    case .parallel: .parallel
    case .archive: .archive
    case .appWindow: .appWindow
    case .armchair: .armchair
    case .calendarDays: .calendarDays
    case .audioLines: .audioLines
    case .globe: .globe
    case .bell: .bell
    case .hardDrive: .hardDrive
    case .keyRound: .keyRound
    case .laptop: .laptop
    case .messageCircle: .messageCircle
    case .monitorSmartphone: .monitorSmartphone
    case .pcCase: .pcCase
    case .smartphone: .smartphone
    case .tablet: .tablet
    case .tabletSmartphone: .tabletSmartphone
    case .userPlus: .userPlus
    }
  }
}
