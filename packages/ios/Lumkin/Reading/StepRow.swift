import SwiftUI

struct StepRow: View {
  let step: Step
  let others: [ThreadEvent.Page]
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @Environment(\.openURL) private var openURL
  @Environment(FileShelf.self) private var shelf
  @Environment(FileOpener.self) private var opener
  @State private var open = false

  var body: some View {
    switch step.kind {
    case .thought(let heading, let text):
      VStack(alignment: .leading, spacing: .space4) {
        if let heading { Text(heading).fontWeight(.semibold) }
        if !text.isEmpty { Said(text: text, font: .lumkinSmall) }
      }
      .padding(.vertical, .space8)
    case .said(let text):
      Said(text: text, font: .lumkinSmall).padding(.vertical, .space8)
    case .tool(_, let state):
      if !others.isEmpty {
        Button {
          toggle(false) { open.toggle() }
        } label: {
          line(state, isOpen: open)
        }
        .buttonStyle(.quietPress)
        .accessibilityValue(open ? .Words.threadStepsOpen : .Words.threadStepsClosed)
        if open { found }
      } else if let page = step.page {
        Button {
          openURL(page)
        } label: {
          line(state)
        }
        .buttonStyle(.quietPress)
        .accessibilityHint(.Words.stepFactsOpensPage)
      } else if let file = step.file {
        Button {
          opener.open(file, from: shelf.source)
        } label: {
          line(state)
        }
        .buttonStyle(.quietPress)
        .accessibilityHint(.Words.filesOpensFile)
      } else {
        line(state).accessibilityElement(children: .combine)
      }
    }
  }

  private var found: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(others, id: \.url) { page in
        if let address = page.address {
          Button {
            openURL(address)
          } label: {
            StepWords(title: page.shownTitle, fact: page.title == nil ? nil : page.site)
          }
          .buttonStyle(.quietPress)
          .accessibilityHint(.Words.stepFactsOpensPage)
        }
      }
    }
    .transition(.opacity)
  }

  private func line(_ state: Step.State, isOpen: Bool? = nil) -> some View {
    StepWords(
      icon: icon, title: step.title, isCode: isCommand, isStrong: true,
      fact: hasFailed ? String(words: .Words.filesOpenAgain) : step.fact,
      danger: hasFailed || state == .failed, isOpen: isOpen, isOpening: isOpening)
  }

  private var icon: ImageResource {
    switch step.subject {
    case .search: .search
    case .page: .globe
    case .readFile, .wroteFile, .editedFile: .fileText
    case .command: .squareTerminal
    case nil: .check
    }
  }

  private var isCommand: Bool { if case .command = step.subject { true } else { false } }

  private var isOpening: Bool { step.file != nil && opener.opening == step.file?.event }

  private var hasFailed: Bool { step.file != nil && opener.failed == step.file?.event }
}

private struct StepWords: View {
  var icon: ImageResource?
  let title: String
  var isCode = false
  var isStrong = false
  let fact: String?
  var danger = false
  var isOpen: Bool?
  var isOpening = false

  @Environment(\.dynamicTypeSize) private var textSize
  @ScaledMetric private var column = 16

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: .space12) {
      ZStack {
        if let icon { Icon(image: icon, size: 16).opacity(isOpening ? 0 : 1) }
        if isOpening { Turning() }
      }
      .frame(width: column, height: column)
      .alignmentGuide(.firstTextBaseline) { $0[.bottom] * 0.82 }
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: title)
          .fontDesign(isCode ? .monospaced : nil)
          .fontWeight(isStrong ? .medium : .regular)
          .foregroundStyle(.ink)
          .lineLimit(textSize.isAccessibilitySize ? 6 : 2)
        HStack(spacing: .space6) {
          if let fact { Text(verbatim: fact).lineLimit(textSize.isAccessibilitySize ? 3 : 1) }
          if let isOpen {
            Icon(image: .chevronRight, size: 14).rotationEffect(.degrees(isOpen ? 90 : 0))
          }
        }
        .font(.lumkinNote)
        .foregroundStyle(danger ? .danger : .ink2)
      }
      .multilineTextAlignment(.leading)
    }
    .padding(.vertical, .space4)
    .frame(minHeight: 44)
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(.rect)
  }
}
