import SwiftUI

struct Letters {
  var showsFrom = false
  var press: (Letter, Letter.Press) async throws -> Void = { _, _ in }
}

struct LetterCard: View {
  let letter: Letter
  let before: Letter?
  let letters: Letters
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @State private var showsAll = false
  @State private var isOpen = false
  @State private var isPostmarked: Bool

  init(
    letter: Letter, before: Letter?, letters: Letters,
    toggle: @escaping (_ toStart: Bool, _ change: @escaping () -> Void) -> Void
  ) {
    self.letter = letter
    self.before = before
    self.letters = letters
    self.toggle = toggle
    _isPostmarked = State(initialValue: letter.state == .done)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if isLine {
        LetterLine(letter: letter, isOpen: isOpen) { toggle(isOpen) { isOpen.toggle() } }
      } else if lines.isEmpty {
        Spacer().frame(height: .space16)
      } else {
        firstLine
      }
      if !isShut {
        LetterPage(
          letter: letter, before: before, lines: isLine ? lines : Array(lines.dropFirst()),
          marks: marks, folds: !isLine, isUnsent: isUnsent, showsAll: showsAll,
          toggle: { toggle(showsAll) { showsAll.toggle() } }
        )
        .transition(.opacity)
      }
      if !isLine {
        LetterFoot(letter: letter, send: letters.press)
          .modifier(StaysInReach(isOn: showsAll, paper: paper))
          .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .foregroundStyle(.ink)
    .overlay(alignment: .topTrailing) {
      LetterPicture(letter: letter, paper: paper)
        .opacity(isUnsent ? 0.6 : 1)
        .scaleEffect(isShut ? 0.5 : 1, anchor: .topTrailing)
        .offset(x: -.space16, y: isShut ? .space12 : .space16)
        .allowsHitTesting(false)
    }
    .clipShape(.rect(cornerRadius: .cornerCard))
    .background { RoundedRectangle(cornerRadius: .cornerCard).fill(.raised(paper)) }
    .coordinateSpace(.named(StaysInReach.letter))
    .accessibilityElement(children: .contain)
    .accessibilityLabel(letter.subject(since: nil).text)
    .sensoryFeedback(.success, trigger: letter.isSent) { $1 }
    .onChange(of: letter.state) { _, state in
      if state == .done { announce(String(words: letter.action.words.sent)) }
      if state == .failed { announce(String(words: letter.action.words.failed)) }
    }
    .task(id: letter.isSent) {
      guard letter.isSent, !isPostmarked else { return }

      do { try await Task.sleep(for: .milliseconds(900)) } catch { return }
      toggle(false) { isPostmarked = true }
    }
  }

  private var isLine: Bool { letter.isSent ? isPostmarked : letter.isOver }

  private var isShut: Bool { isLine && !isOpen }

  private var isUnsent: Bool { isLine && !letter.isSent }

  private var marks: Bool { [.waiting, .failed, .asked].contains(letter.state) }

  private var paper: Color { isUnsent ? .recessed : .letter }

  private var lines: [Letter.Piece] { letter.lines(since: before, showsFrom: letters.showsFrom) }

  @ViewBuilder private var firstLine: some View {
    if let first = lines.first {
      Marked(pieces: [first], marks: marks)
        .font(.lumkinSmall)
        .foregroundStyle(.ink2)
        .padding(.trailing, letter.hasPicture ? .space64 : 0)
        .padding(.horizontal, .space20)
        .padding(.top, .space16)
    }
  }
}

private struct LetterLine: View {
  let letter: Letter
  let isOpen: Bool
  let toggle: () -> Void

  var body: some View {
    Button(action: toggle) {
      HStack(spacing: .space4) {
        Text(letter.isSent && isOpen ? String(words: letter.action.words.sent) : letter.folded)
          .multilineTextAlignment(.leading)
          .foregroundStyle(letter.isSent ? .ink : .ink2)
        Icon(image: .chevronRight, size: 14)
          .rotationEffect(.degrees(isOpen ? -90 : 90))
          .foregroundStyle(.ink3)
      }
      .font(.lumkinSmall)
      .padding(.leading, .space20)
      .padding(.trailing, letter.hasPicture ? isOpen ? .space64 : .space32 : 0)
      .padding(.trailing, .space20)
      .padding(.vertical, .space12)
      .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
    .accessibilityValue(isOpen ? .Words.threadStepsOpen : .Words.threadStepsClosed)
  }
}

private struct LetterPicture: View {
  let letter: Letter
  let paper: Color

  var body: some View {
    switch letter.action {
    case .email: Stamp(paper: paper, isSent: letter.isSent)
    case .invitation(let invitation):
      DayPage(
        weekday: invitation.weekday, day: invitation.day, paper: paper, isSent: letter.isSent)
    case .share: EmptyView()
    }
  }
}

nonisolated extension Letter {
  fileprivate var isSent: Bool { state == .done }

  fileprivate var hasPicture: Bool { action.share == nil }
}
