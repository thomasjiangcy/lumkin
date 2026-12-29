import SwiftUI

struct QuestionSheet<Answer: Equatable, Details: View>: View {
  struct Choice {
    let answer: Answer
    let words: LocalizedStringResource
    var busy: LocalizedStringResource?
  }

  let card: OpenCard
  let note: String
  let no: Choice
  let yes: Choice
  let answer: (Answer) async throws -> Void
  @ViewBuilder let details: Details

  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var answering: Answer?
  @State private var hasFailed = false
  @State private var height = CardPage.unknownHeight

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        HStack(alignment: .top, spacing: .space12) {
          CardMark(mark: card.mark, size: 36)
          VStack(alignment: .leading, spacing: .space4) {
            Text(card.title)
              .font(.lumkinLabel)
              .fontWeight(.medium)
              .foregroundStyle(.ink)
              .accessibilityAddTraits(.isHeader)
            details
            Text(hasFailed ? failure : note)
              .font(.lumkinSmall)
              .foregroundStyle(hasFailed ? .danger : .ink2)
          }
        }
        .padding(.space20)
        .padding(.trailing, .space32)
        Rectangle().fill(.line).frame(height: 1)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: .space8) {
            button(no, .quiet)
            button(yes, .primary)
          }
          VStack(spacing: .space8) {
            button(yes, .primary)
            button(no, .quiet)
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

  private func button(_ choice: Choice, _ kind: LumkinButton.Kind) -> some View {
    let isBusy = answering == choice.answer

    return Button(isBusy ? choice.busy ?? choice.words : choice.words) { give(choice.answer) }
      .buttonStyle(.lumkin(kind, busy: isBusy))
  }

  private func give(_ given: Answer) {
    guard answering == nil else { return }
    answering = given
    hasFailed = false

    Task {
      do {
        try await answer(given)
        dismiss()
      } catch {
        answering = nil
        hasFailed = true
        announce(failure)
      }
    }
  }
}
