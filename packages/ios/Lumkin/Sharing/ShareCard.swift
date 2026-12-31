import SwiftUI

struct ShareCard: View {
  let typed: Typed?
  var problem: String?

  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var still
  @FocusState private var isTyping: Bool
  @State private var height: CGFloat = 220
  @State private var isFitted = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: .space12) {
        Flame(working: isSending)
          .id(isSending)
          .frame(maxWidth: .infinity)
          .overlay(alignment: .leading) {
            CloseButton { dismiss() }.fixedSize()
          }
          .padding(.vertical, .space4)
        if let problem {
          Text(problem)
            .font(.lumkinSmall)
            .foregroundStyle(typed == nil ? .ink : .danger)
            .frame(maxWidth: .infinity, alignment: typed == nil ? .center : .leading)
            .transition(.opacity)
        }
        if let typed {
          MessageBox(
            typed: typed, label: String(words: .Words.threadWrite(name: KeptAppearance.name)),
            isTyping: $isTyping)
        }
      }
      .padding(.space16)
      .padding(.bottom, typed == nil ? .space24 : 0)
      .animation(.change, value: problem)
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { fitted in
        withAnimation(still || !isFitted ? nil : .change) { height = fitted }
        isFitted = true
      }
    }
    .scrollBounceBehavior(.basedOnSize)
    .modifier(FillsWidth())
    .modifier(Fitted(height: height))
    .presentationBackground(.surface)
    .tint(.ink)
    .onChange(of: typed != nil, initial: true) { _, canType in isTyping = canType }
    .onChange(of: problem) { _, problem in if let problem { announce(problem) } }
  }

  private var isSending: Bool { typed?.isWorking == true }
}
