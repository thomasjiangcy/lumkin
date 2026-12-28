import SwiftUI
import WebKit

struct CardSheet: View {
  let page: CardPage

  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.verticalSizeClass) private var tallness
  @ScaledMetric(relativeTo: .body) private var text = 16
  @State private var height = CardPage.unknownHeight
  @State private var attempt = 0

  var body: some View {
    ZStack(alignment: .top) {
      GeometryReader { room in
        WebView(page.web)
          .webViewContentBackground(.hidden)
          .webViewBackForwardNavigationGestures(.disabled)
          .webViewLinkPreviews(.disabled)
          .scrollBounceBehavior(.basedOnSize)
          .frame(height: room.size.height)
      }
      .ignoresSafeArea(.container, edges: tallness == .compact ? .vertical : .all)
      .accessibilityHidden(!page.isReady)
      opening.opacity(page.isReady ? 0 : 1)
    }
    .overlay(alignment: .topTrailing) { CloseButton { dismiss() } }
    .animation(.change, value: page.isReady)
    .modifier(FillsWidth())
    .modifier(Fitted(height: height))
    .modifier(FollowsLinks(page: page))
    .modifier(PicksFile(file: page.file))
    .presentationDragIndicator(.visible)
    .presentationBackground(.surface)
    .tint(.ink)
    .task(id: attempt) { await page.open(text: text) }
    .onChange(of: text) { page.grow(to: text) }
    .onChange(of: page.height) { withAnimation(still ? nil : .change) { height = page.height } }
  }

  private var opening: some View {
    VStack(alignment: .leading, spacing: .space16) {
      HStack(alignment: .top, spacing: .space12) {
        CardMark(mark: page.card.mark, size: 36, isProblem: page.card.isProblem)
        Text(page.card.title)
          .font(.lumkinLabel)
          .fontWeight(.medium)
          .foregroundStyle(page.card.isProblem ? .danger : .ink)
      }
      .padding(.trailing, .space32)
      if page.hasFailed {
        Text(.Words.cardsNotOpened)
          .font(.lumkinSmall)
          .foregroundStyle(.danger)
        Button(.Words.buttonsTryAgain) { attempt += 1 }
          .buttonStyle(.lumkin(.primary))
      }
    }
    .padding(.space20)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background { Rectangle().fill(.surface).ignoresSafeArea() }
  }
}

struct CloseButton: View {
  let close: () -> Void

  var body: some View {
    Button(.Words.buttonsClose, systemImage: "xmark", role: .close, action: close)
      .labelStyle(.iconOnly)
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .padding(.space16)
  }
}

struct Fitted: ViewModifier, Animatable {
  var height: CGFloat

  var animatableData: CGFloat {
    get { height }
    set { height = newValue }
  }

  func body(content: Content) -> some View {
    content
      .frame(maxWidth: .infinity, idealHeight: height, maxHeight: .infinity)
      .presentationSizing(.form.fitted(horizontal: false, vertical: true))
      .presentationDetents([.height(height)])
  }
}

struct FillsWidth: ViewModifier {
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var isBesideClock: Bool?

  func body(content: Content) -> some View {
    content
      .ignoresSafeArea(.container, edges: isBesideClock == false ? .horizontal : [])
      .background {
        Rectangle()
          .fill(.surface)
          .onGeometryChange(for: Bool.self, of: Self.reachesClock) { reaches in
            withAnimation(still || isBesideClock == nil ? nil : .change) { isBesideClock = reaches }
          }
          .ignoresSafeArea()
      }
  }

  private nonisolated static func reachesClock(_ card: GeometryProxy) -> Bool {
    guard #available(iOS 27.1, *) else { return true }

    return !card.reservedRegions(kind: .occlusion).isEmpty
  }
}
