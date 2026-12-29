import SwiftUI
import WebKit

struct NookScreen: View {
  let name: String
  let scene: String?

  @Environment(\.dismiss) private var dismiss
  @State private var page: NookPage
  @State private var attempt = 0

  init(name: String, scene: String?, page: @autoclosure @escaping () -> NookPage) {
    self.name = name
    self.scene = scene
    _page = State(wrappedValue: page())
  }

  var body: some View {
    ZStack {
      WebView(page.web)
        .webViewContentBackground(.hidden)
        .webViewLinkPreviews(.disabled)
        .opacity(page.isReady ? 1 : 0)
        .accessibilityHidden(!page.isReady)
        .ignoresSafeArea(.container, edges: [.horizontal, .bottom])
      if !page.isReady && !page.hasFailed {
        NookPlaying(play: Nook.play(of: scene))
          .frame(width: 188, height: 188)
          .accessibilityElement()
          .accessibilityLabel(Text(.Words.threadLoading))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .ignoresSafeArea(.container, edges: [.horizontal, .bottom])
      }
      if page.hasFailed {
        VStack(alignment: .leading, spacing: .space16) {
          Text(.Words.cardsNotOpened)
            .font(.lumkinLead)
            .foregroundStyle(.danger)
          Button(.Words.buttonsTryAgain) { attempt += 1 }
            .buttonStyle(.lumkin(.primary))
        }
        .frame(maxWidth: 448)
        .padding(.space20)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .animation(.change, value: page.isReady)
    .background { Rectangle().fill(.bg).ignoresSafeArea() }
    .titled(name)
    .navigationBarBackButtonHidden(page.isInside)
    .toolbar {
      if page.isInside {
        ToolbarItem(placement: .topBarLeading) {
          Button(.Words.nookPageBack, systemImage: "chevron.backward", action: page.back)
        }
      }
    }
    .task(id: attempt) { await page.open() }
    .onChange(of: page.hasLeft) { dismiss() }
  }
}
