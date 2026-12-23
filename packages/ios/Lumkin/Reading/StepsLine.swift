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
      .accessibilityValue(open ? "Open" : "Closed")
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
      case .done: DoingWords(words: words.did, code: words.code)
      case .failed: DoingWords(words: words.did, code: words.code, flag: "failed", danger: true)
      case .stopped: DoingWords(words: words.doing, code: words.code, flag: "stopped")
      case .skipped: DoingWords(words: words.doing, code: words.code, flag: "skipped")
      case .waiting: DoingWords(words: words.doing, code: words.code, flag: "waiting for you")
      case .asked, .running: DoingWords(words: words.doing, code: words.code)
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
  let words: String
  var code: String?
  var flag: String?
  var danger = false

  var body: some View {
    Text("\(words)\(shownCode)\(shownFlag)")
  }

  private var shownCode: Text {
    guard let code, !code.isEmpty else { return Text(verbatim: "") }
    return Text(" \(Text(verbatim: code).monospaced().foregroundStyle(.ink))")
  }

  private var shownFlag: Text {
    guard let flag else { return Text(verbatim: "") }
    return Text(verbatim: " · \(flag)").foregroundStyle(danger ? .danger : .ink2)
  }
}

struct WorkingLine: View {
  let words: ToolWords?

  @State private var since = Date.now

  var body: some View {
    Group {
      if let words {
        DoingWords(words: words.doing, code: words.code).lineLimit(2)
      } else {
        TimelineView(.periodic(from: since, by: 1)) { time in
          Text("Thinking\(lasted(until: time.date))").monospacedDigit()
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
    return seconds < 60 ? " · \(seconds)s" : " · \(seconds / 60)m \(seconds % 60)s"
  }
}
