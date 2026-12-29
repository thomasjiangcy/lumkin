import SwiftUI

struct Bubble: View {
  let message: Message
  let mine: Bool
  let last: Bool
  let selected: Bool
  let open: (() -> Void)?
  var lifted: Lifted?
  var lift: (Lifted) -> Void = { _ in }
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @Environment(OpenNooks.self) private var openNooks: OpenNooks?
  @State private var place = Place()
  @State private var showsSteps = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let from = message.from { NameStrip(name: from) }
      if !pictures.isEmpty {
        PictureGrid(files: pictures)
          .allowsHitTesting(lifted == nil)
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
    .onTapGesture { if lifted == nil { open?() } }
    .onGeometryChange(for: CGSize.self, of: \.size) { place.size = $0 }
    .gesture(
      Hold(isEnabled: lifted == nil && (open != nil || !message.text.isEmpty)) { lift(from: $0) }
    )
    .accessibilityElement(children: .contain)
    .accessibilityLabel(mine ? .Words.threadYou : "Lumkin")
    .accessibilityActions {
      if lifted == nil {
        if let open { Button(.Words.threadReply, action: open) }
        if !message.text.isEmpty { Button(.Words.buttonsCopy, action: message.copy) }
      }
    }
  }

  private func lift(from corner: CGPoint) {
    lift(
      Lifted(
        place: CGRect(origin: corner, size: place.size), words: place.words,
        showsSteps: showsSteps))
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: .space8) {
      if !message.steps.isEmpty {
        StepsLine(
          steps: message.steps, answers: hasAnswer, open: $showsSteps, toggle: toggle
        )
        .allowsHitTesting(lifted == nil)
        .onAppear { if let lifted { showsSteps = lifted.showsSteps } }
      }
      ForEach(videos.indices, id: \.self) {
        SpokenWords(file: videos[$0], isWaiting: isWaiting, toggle: toggle)
      }
      .allowsHitTesting(lifted == nil)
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
      .allowsHitTesting(lifted == nil)
      if !message.text.isEmpty {
        if let lifted {
          SelectableText(
            words: mine ? .plain(message.text) : .said(message.text),
            color: mine ? .onAccent : .ink, was: mine ? nil : lifted.words)
        } else if mine {
          LongWords(text: message.text, toggle: toggle)
        } else {
          Said(text: message.text)
            .onGeometryChange(for: CGSize.self, of: \.size) { place.words = $0 }
        }
      }
      if let about = message.about {
        Text(about).font(.lumkinLabel).foregroundStyle(.ink2)
      }
      if let nook = message.nook {
        Button(.Words.nooksOpen(name: nook.name)) {
          openNooks?.open(.nook(id: nook.id, name: nook.name))
        }
        .buttonStyle(.lumkin(.plain))
        .allowsHitTesting(lifted == nil)
        .padding(.bottom, .space4)
      }
    }
    .padding(.horizontal, .space12)
    .padding(.vertical, .space8)
  }

  private var hasWords: Bool { !message.steps.isEmpty || hasAnswer }

  private var hasAnswer: Bool {
    !files.isEmpty || !videos.isEmpty || !message.text.isEmpty || message.about != nil
      || message.nook != nil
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
      shape.yourPaper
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

extension Shape {
  var yourPaper: some View {
    fill(
      .accent
        .shadow(.inner(color: .accentEdgeLight, radius: 0, y: 1))
        .shadow(.drop(color: .accentEdgeDark, radius: 0, y: 1)))
  }
}

extension Message {
  func copy() { UIPasteboard.general.string = text }
}

struct Lifted: Equatable {
  let place: CGRect
  let words: CGSize?
  let showsSteps: Bool
}

private final class Place {
  var size = CGSize.zero
  var words: CGSize?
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
