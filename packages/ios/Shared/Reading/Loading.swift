import SwiftUI

struct Loading: View {
  @State private var isSlow = false

  var body: some View {
    Text(.Words.threadLoading)
      .font(.lumkinSmall)
      .foregroundStyle(.ink2)
      .opacity(isSlow ? 1 : 0)
      .task {
        try? await Task.sleep(for: .seconds(TimeInterval.wait))
        withAnimation(.arrive) { isSlow = true }
      }
  }
}
