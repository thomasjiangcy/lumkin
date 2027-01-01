import SwiftUI

struct DockNotes: View {
  let writing: Writing
  let isOffline: Bool

  var body: some View {
    Group {
      if isOffline {
        status(Text(.Words.threadReconnecting))
      } else if let updated = writing.updatedTo {
        status(
          HStack(spacing: .space4) {
            Icon(image: .check, size: 14).foregroundStyle(.warm)
            Text(.Words.releaseUpdated(version: ReleaseNotice.short(updated)))
          })
      }
      if let problem = writing.problem {
        Text(problem)
          .font(.lumkinSmall)
          .foregroundStyle(.danger)
          .padding(.horizontal, .space4)
          .transition(.opacity)
      }
    }
  }

  private func status(_ words: some View) -> some View {
    words
      .font(.lumkinNote)
      .foregroundStyle(.ink2)
      .frame(maxWidth: .infinity)
      .transition(.opacity)
  }
}

struct DockGround: ViewModifier {
  let writing: Writing
  let isOffline: Bool
  let color: Color
  let hasNote: Bool

  func body(content: Content) -> some View {
    content
      .animation(.change, value: isOffline)
      .animation(.change, value: writing.updatedTo)
      .animation(.change, value: writing.problem)
      .onChange(of: writing.problem) { _, problem in if let problem { announce(problem) } }
      .frame(maxWidth: 620)
      .frame(maxWidth: .infinity)
      .padding(.horizontal, .space20)
      .padding(.top, .space8)
      .padding(.bottom, .space12)
      .background {
        Rectangle().fill(color).ignoresSafeArea().padding(.top, hasNote ? 0 : .space32)
      }
  }
}
