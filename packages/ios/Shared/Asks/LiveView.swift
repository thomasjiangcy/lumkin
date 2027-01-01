import SwiftUI
import WebKit

struct LiveView: View {
  let page: LivePage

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
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .animation(.change, value: page.isReady)
    .tint(.ink)
    .task(id: attempt) { await page.open() }
  }
}
