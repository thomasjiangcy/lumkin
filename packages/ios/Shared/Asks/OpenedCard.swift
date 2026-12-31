import SwiftUI
import WebKit

struct OpenedCard: View {
  let page: CardPage
  let close: (() -> Void)?

  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.verticalSizeClass) private var tallness
  @Growing(relativeTo: .body) private var text = 16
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
      opening
    }
    .overlay(alignment: .topTrailing) {
      if let close { CloseButton(close: close).padding(.space16) }
    }
    .animation(.change, value: page.isReady)
    .modifier(FitsCard(height: height))
    .modifier(FollowsLinks(page: page))
    .modifier(PicksFile(file: page.file))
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
          .keyboardShortcut(.card)
      }
    }
    .padding(.space20)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .opacity(page.isReady ? 0 : 1)
    .animation(nil, value: page.isReady)
    .background {
      Rectangle().fill(.surface).opacity(page.isReady ? 0 : 1).ignoresSafeArea()
    }
    .allowsHitTesting(!page.isReady)
  }
}
