import SwiftUI
import WebKit

struct ShowsLive: ViewModifier {
  @Bindable var cards: ShownCards

  func body(content: Content) -> some View {
    content.fullScreenCover(item: $cards.live) { LiveSheet(page: $0) }
  }
}

struct LiveSheet: View {
  let page: LivePage

  @Environment(\.dismiss) private var dismiss
  @State private var attempt = 0

  var body: some View {
    ZStack {
      WebView(page.web)
        .webViewContentBackground(.hidden)
        .webViewBackForwardNavigationGestures(.disabled)
        .webViewLinkPreviews(.disabled)
        .ignoresSafeArea(.keyboard)
        .opacity(page.isReady ? 1 : 0)
      if page.hasFailed {
        VStack(spacing: .space16) {
          Text(.Words.cardsNotOpened).font(.lumkinSmall).foregroundStyle(.danger)
          Button(.Words.buttonsTryAgain) { attempt += 1 }.buttonStyle(.lumkin(.primary))
        }
      }
    }
    .overlay(alignment: .topTrailing) {
      if !page.isReady { CloseButton().padding(.space16) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      VStack(spacing: 0) {
        Rectangle().fill(.bg)
        Rectangle().fill(page.isReady ? .surface : .bg)
      }
      .ignoresSafeArea()
    }
    .animation(.change, value: page.isReady)
    .tint(.ink)
    .task(id: attempt) { await page.open() }
    .onChange(of: page.isLeft) { dismiss() }
  }
}
