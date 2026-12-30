import SwiftUI

struct LetterFoot: View {
  let letter: Letter
  let send: (Letter, Letter.Press) async throws -> Void

  @State private var pressedAt: Date?
  @State private var failedAt: Date?

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let question = letter.asked {
        LetterQuestion(question: question) { press(.answer($0)) }.disabled(isBusy)
      }
      if failedAt == letter.changedAt {
        Text(.Words.cardsFailed)
          .font(.lumkinSmall)
          .foregroundStyle(.danger)
          .padding(.horizontal, .space20)
          .padding(.bottom, .space8)
      }
      if letter.state != .asked || letter.record != nil {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: .space8) {
            status
            Spacer(minLength: 0)
            row
          }
          VStack(alignment: .leading, spacing: .space8) {
            status
            row.frame(maxWidth: .infinity, alignment: .trailing)
          }
          VStack(alignment: .leading, spacing: .space8) {
            status
            yes
            other
            no
          }
        }
        .frame(minHeight: 44)
        .padding(.leading, .space20)
        .padding(.trailing, .space16)
        .padding(.top, .space4)
        .padding(.bottom, .space16)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var isBusy: Bool { pressedAt == letter.changedAt }

  @ViewBuilder private var status: some View {
    if let words = statusWords {
      Text(words).font(.lumkinSmall).foregroundStyle(.ink2)
    }
  }

  private var statusWords: LocalizedStringResource? {
    switch letter.state {
    case .failed: letter.action.words.failed
    case .going, .sending: letter.action.words.sending
    case .done: letter.action.words.sent
    default: nil
    }
  }

  private var row: some View {
    HStack(spacing: .space8) {
      no
      other
      yes
    }
    .fixedSize(horizontal: true, vertical: false)
  }

  private var hasOther: Bool {
    switch letter.state {
    case .waiting, .failed: letter.action.share?.record != nil
    case .asked: letter.record?.calendar != nil
    default: false
    }
  }

  @ViewBuilder private var no: some View {
    switch letter.state {
    case .waiting, .failed: button(letter.action.words.discard, .quiet, .discard, narrow: .space4)
    case .asked: button(.Words.buttonsBack, .quiet, .answer("back"), narrow: .space4)
    default: EmptyView()
    }
  }

  @ViewBuilder private var other: some View {
    if hasOther {
      letter.state == .asked
        ? button(.Words.buttonsWholeCalendar, .plain, .answer("calendar"))
        : button(.Words.buttonsAlwaysAllow, .plain, .answer("always"))
    }
  }

  @ViewBuilder private var yes: some View {
    switch letter.state {
    case .waiting, .failed: button(approve, .primary, .approve)
    case .asked:
      button(
        hasOther ? .Words.buttonsThisEvent : .Words.buttonsAlwaysAllow, .primary, .answer("record"))
    case .going where letter.answer == nil:
      UndoButton(isBusy: isBusy) { press(.undo) }
    default: EmptyView()
    }
  }

  private func button(
    _ words: LocalizedStringResource, _ look: LumkinButton.Kind, _ press: Letter.Press,
    narrow: CGFloat = .space12
  ) -> some View {
    Button(words) { self.press(press) }
      .buttonStyle(.lumkin(look, busy: isBusy, inset: hasOther ? narrow : .space16))
      .disabled(isBusy)
  }

  private var approve: LocalizedStringResource {
    let words = letter.action.words
    if isBusy { return words.sending }
    return letter.state == .failed ? words.sendAgain : words.send
  }

  private func press(_ press: Letter.Press) {
    guard !isBusy else { return }
    let at = letter.changedAt
    pressedAt = at
    failedAt = nil

    Task {
      do {
        try await send(letter, press)
      } catch {
        pressedAt = nil
        failedAt = at
        if letter.changedAt == at { announce(String(words: .Words.cardsFailed)) }
      }
    }
  }
}

private struct LetterQuestion: View {
  let question: Letter.Question
  let choose: (String) -> Void

  private func look(of choice: Letter.Question.Choice) -> LumkinButton.Kind {
    switch choice.value {
    case "ALLOW_ONCE": .primary
    case "DENY_ONCE": .quiet
    default: .plain
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: .space8) {
      VStack(alignment: .leading, spacing: .space4) {
        if !question.title.isEmpty { Text(verbatim: question.title).fontWeight(.medium) }
        if !question.message.isEmpty { Said(text: question.message, font: .lumkinSmall) }
      }
      .font(.lumkinSmall)
      .padding(.bottom, .space4)
      ForEach(question.choices, id: \.value) { choice in
        Button(choice.label) { choose(choice.value) }
          .buttonStyle(.lumkin(look(of: choice)))
          .multilineTextAlignment(.center)
      }
    }
    .padding(.top, .space16)
    .padding(.bottom, .space20)
    .overlay(alignment: .top) { Rectangle().fill(.line).frame(height: 1) }
    .padding(.horizontal, .space20)
  }
}

private struct UndoButton: View {
  let isBusy: Bool
  let undo: () -> Void

  @State private var left: CGFloat = 1

  var body: some View {
    Button(.Words.buttonsUndo, action: undo)
      .buttonStyle(.lumkin(.draining(left), busy: isBusy))
      .disabled(isBusy)
      .onAppear { withAnimation(.linear(duration: .undo)) { left = 0 } }
  }
}

struct StaysInReach: ViewModifier {
  nonisolated static let letter = "letter"

  let isOn: Bool
  let paper: Color

  func body(content: Content) -> some View {
    content
      .background {
        if isOn {
          Rectangle().fill(paper).padding(.bottom, -.space64)
            .overlay(alignment: .top) {
              LinearGradient(
                colors: [paper.opacity(0), paper], startPoint: .top, endPoint: .bottom
              )
              .frame(height: .space24)
              .offset(y: -.space24)
            }
        }
      }
      .visualEffect { [isOn] foot, place in
        foot.offset(y: isOn ? Self.lift(in: place) : 0)
      }
  }

  nonisolated private static func lift(in place: GeometryProxy) -> CGFloat {
    guard let seen = place.bounds(of: .scrollView(axis: .vertical)),
      let letter = place.bounds(of: .named(letter))
    else { return 0 }

    return min(0, max(seen.maxY - place.size.height - .space24, letter.minY + .space64 * 2))
  }
}
