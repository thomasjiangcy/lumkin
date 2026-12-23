import SwiftUI

struct Bubble: View {
  let message: Message
  let mine: Bool
  let last: Bool
  let selected: Bool
  let open: (() -> Void)?

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let from = message.from { NameStrip(name: from) }
      VStack(alignment: .leading, spacing: .space8) {
        if !message.steps.isEmpty { StepsLine(steps: message.steps) }
        ForEach(message.files.indices, id: \.self) { FileRow(file: message.files[$0]) }
        if !message.text.isEmpty {
          if mine { Words(text: message.text) } else { Said(text: message.text) }
        }
        if let about = message.about {
          Text(about).font(.lumkinLabel).foregroundStyle(.ink2)
        }
      }
      .padding(.horizontal, .space12)
      .padding(.vertical, .space8)
      if let thread = message.thread {
        ThreadLine(thread: thread, mine: mine, selected: selected) { open?() }
      }
    }
    .foregroundStyle(mine ? .onAccent : .ink)
    .fixedSize(horizontal: false, vertical: true)
    .clipShape(shape)
    .background { paper }
    .contentShape(.rect)
    .onTapGesture { open?() }
    .contentShape(.contextMenuPreview, shape)
    .contextMenu {
      if let open {
        Button("Reply in thread", image: .reply, action: open)
      }
      if !message.text.isEmpty {
        Button("Copy", systemImage: "document.on.document") {
          UIPasteboard.general.string = message.text
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(mine ? "You" : "Lumkin")
  }

  private var shape: UnevenRoundedRectangle {
    UnevenRoundedRectangle(
      topLeadingRadius: .cornerBubble,
      bottomLeadingRadius: last && !mine ? .cornerSmall : .cornerBubble,
      bottomTrailingRadius: last && mine ? .cornerSmall : .cornerBubble,
      topTrailingRadius: .cornerBubble)
  }

  @ViewBuilder private var paper: some View {
    if mine {
      shape.fill(
        .accent
          .shadow(.inner(color: .accentEdgeLight, radius: 0, y: 1))
          .shadow(.drop(color: .accentEdgeDark, radius: 0, y: 1)))
    } else {
      shape.fill(
        .surface
          .shadow(.inner(color: .edgeLight, radius: 0, y: 1))
          .shadow(.drop(color: .edgeDark, radius: 0, y: 1))
          .shadow(.drop(color: .lift, radius: 2.5, y: 2))
      )
      .strokeBorder(.hairline)
    }
  }
}

private struct NameStrip: View {
  let name: String

  var body: some View {
    Text(name)
      .font(.lumkinSmall)
      .fontWeight(.semibold)
      .lineLimit(1)
      .padding(.horizontal, .space12)
      .padding(.vertical, .space8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.flameTint)
  }
}

private struct Words: View {
  let text: String

  var body: some View {
    Text(verbatim: text)
      .font(.lumkinBody)
      .lineHeight(.multiple(factor: .leadingMessage))
  }
}

private struct FileRow: View {
  let file: SentFile

  @ScaledMetric private var tile = 36

  var body: some View {
    HStack(spacing: .space12) {
      Icon(image: .fileText, size: 18)
        .foregroundStyle(.ink2)
        .frame(width: tile, height: tile)
        .background(.bg, in: .rect(cornerRadius: .cornerControl))
      VStack(alignment: .leading, spacing: 0) {
        Text(file.shownName).font(.lumkinSmall)
        Text(file.about).font(.lumkinNote).opacity(0.72)
      }
      .lineLimit(1)
    }
    .accessibilityElement(children: .combine)
  }
}

private struct ThreadLine: View {
  let thread: ThreadOn
  let mine: Bool
  let selected: Bool
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: .space6) {
        if isUnread {
          Circle()
            .fill(mine ? .onAccent : .accent)
            .frame(width: 8, height: 8)
            .frame(width: 14)
        } else {
          Icon(image: .reply, size: 14)
        }
        if thread.replies > 0 {
          Text("^[\(thread.replies) reply](inflect: true)")
            .fontWeight(isUnread ? .semibold : .regular)
            .layoutPriority(1)
        }
        if let latest { Text(latest) }
      }
      .font(.lumkinNote)
      .lineLimit(1)
      .foregroundStyle(words)
      .padding(.horizontal, .space12)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(ground)
      .overlay(alignment: .top) {
        Rectangle().fill(mine ? .onAccentLine : .hairline).frame(height: 1)
      }
      .contentShape(.rect)
    }
    .buttonStyle(ThreadLinePress(mine: mine))
    .accessibilityValue(isUnread && !thread.asking ? "New" : "")
    .accessibilityHint("Opens the thread")
  }

  private var isUnread: Bool { (thread.unread || thread.asking) && !selected }

  private var latest: String? {
    if thread.asking { return "Waiting for you" }
    if thread.working { return "Replying…" }
    return thread.latest.map(MarkdownBlock.plain)
  }

  private var words: Color {
    mine
      ? isUnread || selected ? .onAccent : .onAccent2
      : isUnread || selected ? .ink : .ink2
  }

  private var ground: some ShapeStyle {
    selected ? AnyShapeStyle(mine ? .accent2 : .recessed2) : AnyShapeStyle(.opacity(0))
  }
}

private struct ThreadLinePress: ButtonStyle {
  let mine: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .background { ground.opacity(configuration.isPressed ? 1 : 0) }
      .animation(.press, value: configuration.isPressed)
  }

  private var ground: Color { mine ? .accent2 : .recessed2 }
}
