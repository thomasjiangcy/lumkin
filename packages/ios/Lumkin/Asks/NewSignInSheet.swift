import SwiftUI

struct NewSignInSheet: View {
  let signIn: NewSignIn
  let answer: (NewSignIn, NewSignIn.Answer) async throws -> Void

  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var answering: NewSignIn.Answer?
  @State private var hasFailed = false
  @State private var height = CardPage.unknownHeight

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        HStack(alignment: .top, spacing: .space12) {
          CardMark(mark: signIn.card.mark, size: 36)
          VStack(alignment: .leading, spacing: .space4) {
            Text(signIn.card.title)
              .font(.lumkinLabel)
              .fontWeight(.medium)
              .foregroundStyle(.ink)
              .accessibilityAddTraits(.isHeader)
            Text(hasFailed ? failure : signIn.question())
              .font(.lumkinSmall)
              .foregroundStyle(hasFailed ? .danger : .ink2)
          }
        }
        .padding(.space20)
        .padding(.trailing, .space32)
        Rectangle().fill(.line).frame(height: 1)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: .space8) {
            no
            yes
          }
          VStack(spacing: .space8) {
            yes
            no
          }
        }
        .disabled(answering != nil)
        .padding(.horizontal, .space20)
        .padding(.vertical, .space12)
      }
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { fitted in
        withAnimation(hasFailed && !still ? .change : nil) { height = fitted }
      }
    }
    .scrollBounceBehavior(.basedOnSize)
    .overlay(alignment: .topTrailing) {
      CloseButton { dismiss() }.padding(.space16).disabled(answering != nil)
    }
    .interactiveDismissDisabled(answering != nil)
    .modifier(FillsWidth())
    .modifier(Fitted(height: height))
    .presentationDragIndicator(.visible)
    .presentationBackground(.surface)
    .tint(.ink)
  }

  private var failure: String { String(words: .Words.cardsFailed) }

  private var no: some View {
    Button(answering == .notMine ? .Words.newSignInSigningOut : .Words.newSignInNo) {
      give(.notMine)
    }
    .buttonStyle(.lumkin(.quiet, busy: answering == .notMine))
  }

  private var yes: some View {
    Button(.Words.newSignInYes) { give(.mine) }
      .buttonStyle(.lumkin(.primary, busy: answering == .mine))
  }

  private func give(_ given: NewSignIn.Answer) {
    guard answering == nil else { return }
    answering = given
    hasFailed = false

    Task {
      do {
        try await answer(signIn, given)
        dismiss()
      } catch {
        answering = nil
        hasFailed = true
        announce(failure)
      }
    }
  }
}
