import SwiftUI

struct LiveSheet: View {
  let page: LivePage

  @Environment(\.dismiss) private var dismiss

  var body: some View {
    LiveView(page: page)
      .overlay(alignment: .topTrailing) {
        if !page.isReady { CloseButton { dismiss() }.padding(.space16) }
      }
      .background {
        VStack(spacing: 0) {
          Rectangle().fill(.bg)
          Rectangle().fill(page.isReady ? .surface : .bg)
        }
        .ignoresSafeArea()
        .animation(.change, value: page.isReady)
      }
      .onChange(of: page.isLeft) { dismiss() }
  }
}
