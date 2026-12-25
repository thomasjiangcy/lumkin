import SwiftUI

struct Bubble: View {
  let message: Message
  let mine: Bool
  let last: Bool
  let selected: Bool
  let open: (() -> Void)?
  let isSelecting: Bool
  let select: (Bool) -> Void
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @State private var place = Place()

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let from = message.from { NameStrip(name: from) }
      if !pictures.isEmpty {
        PictureGrid(files: pictures)
          .padding([.horizontal, .top], .space6)
          .padding(.bottom, hasWords ? 0 : .space6)
      }
      if hasWords { words }
      if let thread = message.thread {
        ThreadLine(thread: thread, mine: mine, selected: selected) { open?() }
      }
    }
    .frame(maxWidth: pictures.isEmpty ? nil : PictureGrid.width + .space12, alignment: .leading)
    .foregroundStyle(mine ? .onAccent : .ink)
    .fixedSize(horizontal: false, vertical: true)
    .clipShape(shape)
    .background { paper }
    .contentShape(.rect)
    .onTapGesture { if isSelecting { select(false) } else { open?() } }
    .contentShape(.contextMenuPreview, shape)
    .gesture(PressPlace { place.press = UIAccessibility.isVoiceOverRunning ? nil : $0 })
    .contextMenu { if !isSelecting, open != nil || !message.text.isEmpty { menu } }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(mine ? .Words.threadYou : "Lumkin")
  }

  private var menu: some View {
    Section {
      if let open {
        Button(.Words.threadReply, image: .reply, action: open)
      }
      if !message.text.isEmpty {
        Button(.Words.buttonsCopy, systemImage: "document.on.document") {
          UIPasteboard.general.string = message.text
        }
        Button(.Words.buttonsSelectText, systemImage: "character.cursor.ibeam") {
          select(true)
        }
      }
    } header: {
      if let at = message.at { Text(Clock().time(at)) }
    }
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: .space8) {
      if !message.steps.isEmpty {
        StepsLine(steps: message.steps, answers: hasAnswer, toggle: toggle)
      }
      ForEach(videos.indices, id: \.self) {
        SpokenWords(file: videos[$0], isWaiting: isWaiting, toggle: toggle)
      }
      ForEach(files.indices, id: \.self) { index in
        if files[index].isAudio {
          VStack(alignment: .leading, spacing: .space4) {
            AudioRow(file: files[index], mine: mine)
            SpokenWords(file: files[index], isWaiting: isWaiting, toggle: toggle)
          }
        } else {
          FileRow(file: files[index])
        }
      }
      if !message.text.isEmpty {
        if mine {
          LongWords(
            text: message.text, isSelecting: isSelecting, press: place.press,
            selected: { select(false) },
            toggle: toggle)
        } else if isSelecting {
          SelectableText(
            words: .said(message.text), color: .ink, was: place.size, press: place.press
          ) {
            select(false)
          }
        } else {
          Said(text: message.text)
            .onGeometryChange(for: CGSize.self, of: \.size) { place.size = $0 }
        }
      }
      if let about = message.about {
        Text(about).font(.lumkinLabel).foregroundStyle(.ink2)
      }
    }
    .padding(.horizontal, .space12)
    .padding(.vertical, .space8)
  }

  private var hasWords: Bool { !message.steps.isEmpty || hasAnswer }

  private var hasAnswer: Bool {
    !files.isEmpty || !videos.isEmpty || !message.text.isEmpty || message.about != nil
  }

  private var isWaiting: Bool { message.event == nil }

  private var pictures: [SentFile] { message.files.filter(\.isPicture) }

  private var videos: [SentFile] {
    pictures.filter { $0.isVideo && ($0.words != nil || $0.note(isWaiting: isWaiting) != nil) }
  }

  private var files: [SentFile] { message.files.filter { !$0.isPicture } }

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

private final class Place {
  var size: CGSize?
  var press: CGPoint?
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
          Text(.Words.threadReplies(count: thread.replies))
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
    .accessibilityValue(Text(.Words.threadNew), isEnabled: isUnread && !thread.asking)
    .accessibilityHint(.Words.threadOpens)
  }

  private var isUnread: Bool { (thread.unread || thread.asking) && !selected }

  private var latest: String? {
    if thread.asking { return String(words: .Words.cardsWaiting) }
    if thread.working { return String(words: .Words.threadReplying) }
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
