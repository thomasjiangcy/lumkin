import SwiftUI

struct ConversationRow: View, Equatable {
  struct Shown: Equatable {
    let item: ThreadItem
    let last: Bool
    let isOpened: Bool
    let opensThreads: Bool
    let isHeld: Bool
    let isHidden: Bool
    let showsFrom: Bool
    let still: Bool
    let canEdit: Bool
  }

  let shown: Shown
  let openThread: (String) -> Void
  let press: (Letter, Letter.Press) async throws -> Void
  let lift: (Held) -> Void
  let moved: (CGRect) -> Void
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void
  let edit: (Asked) -> Void

  static func == (one: Self, other: Self) -> Bool { one.shown == other.shown }

  private var item: ThreadItem { shown.item }

  private var opensThreads: Bool { shown.opensThreads }

  var body: some View {
    switch item.kind {
    case .day(let name):
      Text(name)
        .font(.lumkinNote)
        .foregroundStyle(.ink2)
        .accessibilityAddTraits(.isHeader)
    case .new:
      NewRule()
    case .you(let message):
      HStack(spacing: 0) {
        Spacer(minLength: .space64)
        bubble(message, mine: true)
      }
    case .letter(let letter, let before):
      Beside(flame: opensThreads ? nil : false, working: false, isWide: true) {
        LetterCard(
          letter: letter, before: before,
          letters: Letters(showsFrom: shown.showsFrom, press: press), toggle: toggle
        )
        .transition(.rise(still: shown.still))
      }
    default:
      Beside(flame: opensThreads ? nil : shown.last && item.hasFlame, working: item.isWorking) {
        said.transition(.rise(still: shown.still))
      }
    }
  }

  @ViewBuilder private var said: some View {
    switch item.kind {
    case .lumkin(let message): bubble(message, mine: false)
    case .working(let words): WorkingLine(words: words)
    case .connected(let words): ConnectedLine(words: words)
    case .failed(let words):
      FailedLine(
        words: words,
        edit: shown.canEdit ? item.refused.map { refused in { edit(refused) } } : nil)
    case .stopped: Text(.Words.threadStopped).font(.lumkinLabel).foregroundStyle(.ink2)
    case .day, .new, .you, .letter: EmptyView()
    }
  }

  private func bubble(_ message: Message, mine: Bool) -> some View {
    let open = message.event.flatMap { event in
      shown.opensThreads ? { openThread(event) } : nil
    }

    return Bubble(
      message: message, mine: mine, last: shown.last, selected: shown.isOpened, open: open,
      lift: { lifted in
        lift(
          Held(
            id: item.id, message: message, mine: mine, last: shown.last, lifted: lifted,
            open: open))
      },
      toggle: toggle
    )
    .disabled(shown.isHeld)
    .opacity(shown.isHidden ? 0 : 1)
    .background {
      if shown.isHeld {
        Rectangle().hidden().onGeometryChange(for: CGRect.self) {
          $0.frame(in: .global)
        } action: {
          moved($0)
        }
      }
    }
  }
}

nonisolated extension ThreadItem {
  fileprivate var hasFlame: Bool {
    switch kind {
    case .lumkin, .working: true
    default: false
    }
  }
}

private struct Beside<Content: View>: View {
  let flame: Bool?
  let working: Bool
  var isWide = false
  @ViewBuilder let content: Content

  var body: some View {
    HStack(alignment: .bottom, spacing: .space8) {
      if let flame { Flame(working: working).opacity(flame ? 1 : 0) }
      content
      if !isWide { Spacer(minLength: .space32) }
    }
  }
}

private struct ConnectedLine: View {
  let words: String

  var body: some View {
    HStack(spacing: .space8) {
      Icon(image: .check, size: 16).foregroundStyle(.warm)
      Text(words)
    }
    .font(.lumkinSmall)
    .foregroundStyle(.ink2)
  }
}

private struct FailedLine: View {
  let words: FailureWords
  let edit: (() -> Void)?

  var body: some View {
    VStack(alignment: .leading, spacing: .space4) {
      Text(line)
        .font(.lumkinLabel)
        .lineHeight(.multiple(factor: .leadingText))
      if let detail = words.detail, !detail.isEmpty {
        Text(detail).font(.lumkinNote)
      }
      if let edit {
        Button(action: edit) {
          Text(.Words.failuresEdit).underline().frame(minHeight: 44, alignment: .top)
            .contentShape(.rect)
        }
        .buttonStyle(.quietPress)
        .font(.lumkinLabel)
        .foregroundStyle(.ink)
      }
    }
    .foregroundStyle(.ink2)
  }

  private var line: AttributedString {
    let all = [words.wait, words.next].compactMap(\.self).reduce(words.said) {
      String(words: .Words.sentences(first: $0, second: $1))
    }
    var line = AttributedString(all)

    if let said = line.range(of: words.said) { line[said].foregroundColor = .danger }
    return line
  }
}

private struct NewRule: View {
  var body: some View {
    HStack(spacing: .space12) {
      Text(.Words.threadNew).font(.lumkinNote).fontWeight(.semibold).foregroundStyle(.accent)
      Rectangle().fill(.warm).frame(height: 1)
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}
