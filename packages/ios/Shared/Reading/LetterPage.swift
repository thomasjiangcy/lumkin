import SwiftUI

struct LetterPage: View {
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

struct Marked: View {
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
      part.foregroundColor = piece.isNew ? KeptAppearance.colours.tint : .ink.opacity(0)
      if piece.isNew { part.backgroundColor = KeptAppearance.colours.tint }
      words += part
    }
  }
}
