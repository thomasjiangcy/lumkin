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

  @State private var pressedAt: Date?
  @State private var failedAt: Date?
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
        line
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
        foot
          .modifier(StaysInReach(isOn: showsAll, paper: paper))
          .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .foregroundStyle(.ink)
    .overlay(alignment: .topTrailing) {
      picture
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
    .sensoryFeedback(.success, trigger: isSent) { $1 }
    .onChange(of: letter.state) { _, state in
      if state == .done { announce(String(words: letter.action.words.sent)) }
      if state == .failed { announce(String(words: letter.action.words.failed)) }
    }
    .task(id: isSent) {
      guard isSent, !isPostmarked else { return }

      do { try await Task.sleep(for: .milliseconds(900)) } catch { return }
      toggle(false) { isPostmarked = true }
    }
  }

  @ViewBuilder private var picture: some View {
    switch letter.action {
    case .email: Stamp(paper: paper, isSent: isSent)
    case .invitation(let invitation):
      DayPage(weekday: invitation.weekday, day: invitation.day, paper: paper, isSent: isSent)
    case .share: EmptyView()
    }
  }

  private var hasPicture: Bool { letter.action.share == nil }

  private var isSent: Bool { letter.state == .done }

  private var isLine: Bool { isSent ? isPostmarked : letter.isOver }

  private var isShut: Bool { isLine && !isOpen }

  private var isUnsent: Bool { isLine && !isSent }

  private var isBusy: Bool { pressedAt == letter.changedAt }

  private var marks: Bool { [.waiting, .failed, .asked].contains(letter.state) }

  private var paper: Color { isUnsent ? .recessed : .letter }

  private var lines: [Letter.Piece] { letter.lines(since: before, showsFrom: letters.showsFrom) }

  private var line: some View {
    Button {
      toggle(isOpen) { isOpen.toggle() }
    } label: {
      HStack(spacing: .space4) {
        Text(isSent && isOpen ? String(words: letter.action.words.sent) : letter.folded)
          .multilineTextAlignment(.leading)
          .foregroundStyle(isUnsent ? .ink2 : .ink)
        Icon(image: .chevronRight, size: 14)
          .rotationEffect(.degrees(isOpen ? -90 : 90))
          .foregroundStyle(.ink3)
      }
      .font(.lumkinSmall)
      .padding(.leading, .space20)
      .padding(.trailing, hasPicture ? isOpen ? .space64 : .space32 : 0)
      .padding(.trailing, .space20)
      .padding(.vertical, .space12)
      .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
    .accessibilityValue(isOpen ? .Words.threadStepsOpen : .Words.threadStepsClosed)
  }

  @ViewBuilder private var firstLine: some View {
    if let first = lines.first {
      Marked(pieces: [first], marks: marks)
        .font(.lumkinSmall)
        .foregroundStyle(.ink2)
        .padding(.trailing, hasPicture ? .space64 : 0)
        .padding(.horizontal, .space20)
        .padding(.top, .space16)
    }
  }

  private var foot: some View {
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
    case .waiting, .failed: button(send, .primary, .approve)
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

  private var send: LocalizedStringResource {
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
        try await letters.press(letter, press)
      } catch {
        pressedAt = nil
        failedAt = at
        if letter.changedAt == at { announce(String(words: .Words.cardsFailed)) }
      }
    }
  }
}

private struct LetterPage: View {
  let letter: Letter
  let before: Letter?
  let lines: [Letter.Piece]
  let marks: Bool
  let folds: Bool
  let isUnsent: Bool
  let showsAll: Bool
  let toggle: () -> Void

  @ScaledMetric(relativeTo: .body) private var line = 16 * CGFloat.leadingMessage

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(lines.indices, id: \.self) { Marked(pieces: [lines[$0]], marks: marks) }
          .font(.lumkinSmall)
          .foregroundStyle(.ink2)
        Balanced {
          Marked(pieces: [subject], marks: marks, leading: .leadingTitle)
            .font(isLong ? .lumkinLetter2 : .lumkinLetter)
            .lineLimit(isClamped && !showsAll ? 5 : nil)
        }
        .padding(.top, lines.isEmpty ? 0 : .space4)
        .accessibilityAddTraits(.isHeader)
        Facts(
          when: letter.when(since: before), under: letter.underTitle(since: before), marks: marks
        )
        .padding(.top, .space8)
      }
      .padding(.trailing, letter.action.share == nil ? .space64 : 0)
      if let invitation = letter.action.invitation {
        Guests(letter: letter, before: before, invitation: invitation, marks: marks)
          .padding(.top, .space16)
      }
      if let shown = letter.shown {
        WhatIsShared(shown: shown, ground: isUnsent ? .letter : .recessed)
          .padding(.top, .space12)
      }
      if let share = letter.action.share, letter.record == nil {
        SmallLine(text: share.why).padding(.top, .space12)
      }
      if hasText { words.padding(.top, .space20) }
    }
    .padding(.horizontal, .space20)
    .padding(.bottom, .space16)
  }

  private var subject: Letter.Piece { letter.subject(since: before) }

  private var isLong: Bool { letter.action.share != nil || subject.text.count > 36 }

  private var hasText: Bool {
    letter.action.email != nil || !letter.text(since: nil).paragraphs.isEmpty
  }

  private var isClamped: Bool { folds && letter.action.share == nil && subject.text.count > 110 }

  @ViewBuilder private var words: some View {
    let (paragraphs, isLittleChanged) = letter.text(since: before)

    if folds {
      UpTo(height: line * 13.5) {
        ViewThatFits(in: .vertical) {
          VStack(alignment: .leading, spacing: .space6) {
            LetterWords(paragraphs: paragraphs, marks: marks)
            if isClamped { ShowAll(isOpen: showsAll, toggle: toggle) }
          }
          VStack(alignment: .leading, spacing: .space6) {
            if isLittleChanged && !showsAll {
              LetterWords(paragraphs: paragraphs.filter(\.isChanged), marks: marks)
              Text(.Words.emailRestIsSame)
                .font(.lumkinSmall)
                .foregroundStyle(.ink2)
                .padding(.top, .space6)
            } else {
              LetterWords(paragraphs: paragraphs, marks: marks)
                .modifier(Folded(height: line * 10, isOpen: showsAll))
            }
            ShowAll(isOpen: showsAll, toggle: toggle)
          }
          .fixedSize(horizontal: false, vertical: true)
        }
      }
    } else {
      LetterWords(paragraphs: paragraphs, marks: marks)
    }
  }
}

private struct Facts: View {
  let when: [Letter.Piece]
  let under: [Letter.Piece]
  var marks = false

  var body: some View {
    if !when.isEmpty || !under.isEmpty {
      VStack(alignment: .leading, spacing: .space4) {
        if !when.isEmpty {
          VStack(alignment: .leading, spacing: 0) { lines(when) }.font(.lumkinBody)
        }
        lines(under, leading: .leadingStacked).font(.lumkinSmall).foregroundStyle(.ink2)
      }
    }
  }

  private func lines(
    _ pieces: [Letter.Piece], leading: CGFloat = .leadingMessage
  ) -> some View {
    ForEach(pieces.indices, id: \.self) {
      Marked(pieces: [pieces[$0]], marks: marks, leading: leading)
    }
  }
}

private struct WhatIsShared: View {
  let shown: Letter.Shown
  let ground: Color

  var body: some View {
    VStack(alignment: .leading, spacing: .space12) {
      if let title = shown.title {
        VStack(alignment: .leading, spacing: .space4) {
          Text(verbatim: title)
            .font(.lumkinBody.weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
          Facts(
            when: shown.when.map { Letter.Piece(text: $0) },
            under: shown.under.map { Letter.Piece(text: $0) })
        }
      }
      if !shown.paragraphs.isEmpty {
        LetterWords(
          paragraphs: shown.paragraphs, marks: false,
          font: shown.title == nil ? .lumkinBody : .lumkinSmall)
      }
    }
    .padding(.horizontal, .space16)
    .padding(.vertical, .space12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(ground, in: .rect(cornerRadius: .cornerControl))
  }
}

private struct Guests: View {
  let letter: Letter
  let before: Letter?
  let invitation: Invitation
  let marks: Bool

  @ScaledMetric(relativeTo: .title2) private var circle: CGFloat = 34

  var body: some View {
    VStack(alignment: .leading, spacing: .space12) {
      ForEach(invitation.guests.enumerated(), id: \.element.email) { index, guest in
        HStack(spacing: .space12) {
          Text(verbatim: guest.initial)
            .font(.lumkinInitial)
            .frame(width: circle, height: circle)
            .background(index.isMultiple(of: 2) ? .guest : .guest2, in: .circle)
            .accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 0) {
            if !guest.name.isEmpty { line(guest.name, guest).font(.lumkinBody) }
            line(guest.email, guest)
              .font(guest.name.isEmpty ? .lumkinBody : .lumkinSmall)
              .foregroundStyle(guest.name.isEmpty ? .ink : .ink2)
          }
        }
        .accessibilityElement(children: .combine)
      }
      if let toldToo = invitation.toldToo {
        SmallLine(text: toldToo)
      }
    }
  }

  private func line(_ text: String, _ guest: Invitation.Guest) -> some View {
    Marked(
      pieces: [Letter.Piece(text: text, isNew: letter.isNew(guest, since: before))], marks: marks,
      leading: 1.25)
  }
}

private struct SmallLine: View {
  let text: String

  var body: some View {
    Text(verbatim: text)
      .font(.lumkinSmall)
      .foregroundStyle(.ink2)
      .fixedSize(horizontal: false, vertical: true)
  }
}

private struct LetterWords: View {
  let paragraphs: [Letter.Paragraph]
  let marks: Bool
  var font: Font = .lumkinBody

  var body: some View {
    VStack(alignment: .leading, spacing: .space12) {
      ForEach(paragraphs.indices, id: \.self) {
        Marked(pieces: paragraphs[$0].pieces, marks: marks)
      }
    }
    .font(font)
    .textSelection(.enabled)
  }
}

private struct Marked: View {
  let pieces: [Letter.Piece]
  let marks: Bool
  var leading = CGFloat.leadingMessage

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var isLit = true

  var body: some View {
    Text(verbatim: pieces.map(\.text).joined())
      .lineHeight(.multiple(factor: leading))
      .fixedSize(horizontal: false, vertical: true)
      .background(alignment: .topLeading) {
        if marks && pieces.contains(where: \.isNew) {
          Text(tint)
            .lineHeight(.multiple(factor: leading))
            .opacity(isLit ? 1 : 0)
            .accessibilityHidden(true)
        }
      }
      .onAppear {
        guard !still else { return }

        withAnimation(
          .timingCurve(.ease, duration: .lit / 2).delay(.arrive + .lit / 2)
        ) { isLit = false }
      }
  }

  private var tint: AttributedString {
    pieces.reduce(into: AttributedString()) { words, piece in
      var part = AttributedString(piece.text)
      part.foregroundColor = piece.isNew ? .flameTint : .ink.opacity(0)
      if piece.isNew { part.backgroundColor = .flameTint }
      words += part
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

private struct StaysInReach: ViewModifier {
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
