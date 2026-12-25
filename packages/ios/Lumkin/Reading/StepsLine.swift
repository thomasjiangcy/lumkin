import SwiftUI

struct StepsLine: View {
  let steps: [Step]

  @State private var open = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        withAnimation(open ? .change : .arrive) { open.toggle() }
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
      VStack(alignment: .leading, spacing: .space8) {
        ForEach(steps, content: StepLine.init)
      }
      .padding(.leading, .space12)
      .overlay(alignment: .leading) { Rectangle().fill(.line).frame(width: 1) }
      .padding(.top, .space4)
      .fixedSize(horizontal: false, vertical: true)
      .frame(height: open ? nil : 0, alignment: .top)
      .clipped()
      .opacity(open ? 1 : 0)
      .accessibilityHidden(!open)
    }
    .font(.lumkinSmall)
    .foregroundStyle(.ink2)
  }
}

private struct StepLine: View {
  let step: Step

  var body: some View {
    switch step.kind {
    case .tool(let words, let state):
      switch state {
      case .done: DoingWords(words: words, isDone: true)
      case .failed:
        DoingWords(words: words, isDone: true, flag: .Words.stepStatesFailed, danger: true)
      case .stopped: DoingWords(words: words, flag: .Words.stepStatesStopped)
      case .skipped: DoingWords(words: words, flag: .Words.stepStatesSkipped)
      case .waiting: DoingWords(words: words, flag: .Words.stepStatesWaiting)
      case .asked, .running: DoingWords(words: words)
      }
    case .thought(let heading, let text):
      VStack(alignment: .leading, spacing: .space4) {
        if let heading { Text(heading).fontWeight(.semibold) }
        if !text.isEmpty { Said(text: text, font: .lumkinSmall) }
      }
    case .said(let text):
      Said(text: text, font: .lumkinSmall)
    }
  }
}

struct DoingWords: View {
  let words: ToolWords
  var isDone = false
  var flag: LocalizedStringResource?
  var danger = false

  var body: some View {
    Text("\(said)\(shownFlag)")
  }

  private var said: Text {
    let parts = (isDone ? words.done : words.doing).uppercasedFirst
      .split(separator: ToolWords.gap, maxSplits: 1, omittingEmptySubsequences: false)

    guard let before = parts.first, let after = parts.dropFirst().first else {
      return Text(verbatim: parts.joined())
    }
    guard let code = words.code, !code.isEmpty else {
      return Text(verbatim: "\(before)\(after)".trimmed)
    }
    let shown = Text(verbatim: code).monospaced().foregroundStyle(.ink)
    return Text("\(Text(verbatim: String(before)))\(shown)\(Text(verbatim: String(after)))")
  }

  private var shownFlag: Text {
    guard let flag else { return Text(verbatim: "") }
    return Text(" · \(Text(flag))").foregroundStyle(danger ? .danger : .ink2)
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
    return " · \(String(localized: lasted))"
  }
}
