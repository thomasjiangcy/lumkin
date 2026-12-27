import SwiftUI

struct StepsLine: View {
  let steps: [Step]
  let answers: Bool
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @State private var open = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        toggle(false) { open.toggle() }
      } label: {
        HStack(spacing: .space8) {
          Text(steps.summary).lineLimit(1)
          Icon(image: .chevronRight, size: 14)
            .rotationEffect(.degrees(open ? 90 : 0))
        }
        .contentShape(.rect.inset(by: -.space12))
      }
      .buttonStyle(.quietPress)
      .accessibilityValue(open ? .Words.threadStepsOpen : .Words.threadStepsClosed)
      if open {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(steps.titled) {
            StepRow(step: $0, others: steps.otherPages(from: $0), toggle: toggle)
          }
          if answers {
            Rectangle().fill(.line).frame(height: 1).padding(.vertical, .space8)
          }
        }
        .padding(.top, .space4)
        .transition(.opacity)
      }
    }
    .font(.lumkinSmall)
    .foregroundStyle(.ink2)
  }
}

private struct DoingWords: View {
  let words: ToolWords

  var body: some View {
    let parts = words.doing.uppercasedFirst
      .split(separator: ToolWords.gap, maxSplits: 1, omittingEmptySubsequences: false)

    if let before = parts.first, let after = parts.dropFirst().first {
      if let code = words.code, !code.isEmpty {
        let shown = Text(verbatim: code).monospaced().foregroundStyle(.ink)
        Text("\(Text(verbatim: String(before)))\(shown)\(Text(verbatim: String(after)))")
      } else {
        Text(verbatim: "\(before)\(after)".trimmed)
      }
    } else {
      Text(verbatim: parts.joined())
    }
  }
}

struct WorkingLine: View {
  let words: ToolWords?

  @State private var since = Date.now

  var body: some View {
    Group {
      if let words {
        DoingWords(words: words).lineLimit(2)
      } else {
        TimelineView(.periodic(from: since, by: 1)) { time in
          Text("\(Text(.Words.thinkingNow))\(lasted(until: time.date))").monospacedDigit()
        }
        .onAppear { since = .now }
      }
    }
    .font(.lumkinSmall)
    .foregroundStyle(.ink2)
  }

  private func lasted(until now: Date) -> String {
    let seconds = Int(now.timeIntervalSince(since))

    if seconds < 5 { return "" }
    let lasted: LocalizedStringResource =
      seconds < 60
      ? .Words.timesSeconds(seconds: "\(seconds)")
      : .Words.timesMinutes(minutes: "\(seconds / 60)", seconds: "\(seconds % 60)")
    return " · \(String(words: lasted))"
  }
}
