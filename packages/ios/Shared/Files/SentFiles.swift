import SwiftUI

struct PictureGrid: View {
  let files: [SentFile]

  @Environment(FileShelf.self) private var shelf
  @Environment(FileOpener.self) private var opener
  @Environment(\.pictureSpace) private var space
  @State private var id = UUID()

  static let width: CGFloat = 264

  var body: some View {
    VStack(spacing: .space4) {
      if files.count % 2 == 1 || files.count > 4 {
        picture(0, shape: files.count == 1 ? shape : 1.6)
      }
      ForEach(pairs, id: \.self) { first in
        HStack(spacing: .space4) {
          picture(first, shape: 1)
          picture(first + 1, shape: 1)
        }
      }
    }
    .clipShape(.rect(cornerRadius: .cornerBubble - .space6))
    .frame(maxWidth: Self.width)
  }

  private var shown: Int { min(files.count, 5) }

  private var pairs: [Int] { Array(stride(from: shown % 2, to: shown, by: 2)) }

  private var shape: CGFloat {
    min(max(files.first.flatMap(shelf.shape) ?? 1, 0.8), 2)
  }

  private func picture(_ index: Int, shape: CGFloat) -> some View {
    let id = "\(id)-\(index)"

    return Picture(
      file: files[index], shape: shape,
      more: index == shown - 1 && files.count > shown ? files.count - index : 0
    ) { opener.viewing = FileOpener.Viewing(id: id, files: files, first: index, shape: shape) }
    .grows(from: id, in: space)
  }
}

private struct Picture: View {
  let file: SentFile
  let shape: CGFloat
  let more: Int
  let open: () -> Void

  @Environment(FileShelf.self) private var shelf
  @Environment(FileOpener.self) private var opener
  @State private var isVisible = false
  @State private var loaded: CGImage?

  private var image: CGImage? { isVisible ? loaded ?? shelf.smallPicture(of: file) : nil }

  var body: some View {
    Button(action: open) {
      Rectangle()
        .fill(.line)
        .aspectRatio(shape, contentMode: .fit)
        .overlay {
          ZStack {
            if let image {
              Image(decorative: image, scale: 1).resizable().scaledToFill().transition(.opacity)
            }
          }
          .animation(.change, value: image == nil)
        }
        .overlay {
          if more > 0 {
            Rectangle().fill(.terminal.opacity(0.55))
            Text("+\(more)").font(.lumkinLead).fontWeight(.semibold).foregroundStyle(.onTerminal)
          } else if file.isVideo {
            PlayMark(size: 44)
          }
        }
        .overlay {
          if isOpening {
            Fetching().frame(width: 36, height: 36)
          } else if hasFailed {
            Text(.Words.filesCouldNotOpen)
              .font(.lumkinNote)
              .foregroundStyle(.onTerminal)
              .padding(.horizontal, .space6)
              .background(.terminal.opacity(0.55), in: .rect(cornerRadius: .cornerSmall))
          }
        }
        .overlay(alignment: .bottomTrailing) {
          if file.isVideo, more == 0, let seconds = file.seconds {
            Text(SentFile.length(seconds))
              .font(.lumkinNote)
              .monospacedDigit()
              .foregroundStyle(.onTerminal)
              .padding(.horizontal, .space6)
              .background(.terminal.opacity(0.55), in: .rect(cornerRadius: .cornerSmall))
              .padding(.space6)
          }
        }
        .clipped()
        .geometryGroup()
        .contentShape(.rect)
    }
    .onScrollVisibilityChange(threshold: 0.01) { visible in
      isVisible = visible
      if !visible { loaded = nil }
    }
    .task(id: isVisible) {
      if isVisible { loaded = await shelf.loadSmallPicture(of: file) }
    }
    .buttonStyle(.quietPress)
    .accessibilityLabel(
      more > 0 ? String(words: .Words.filesMore(number: "\(more)")) : file.name ?? kind
    )
    .accessibilityValue(hasFailed ? String(words: .Words.filesCouldNotOpen) : "")
    .accessibilityHint(file.isVideo ? .Words.filesPlaysVideo : .Words.filesOpensPhoto)
  }

  private var isOpening: Bool { file.hash != nil && opener.opening == file.hash }

  private var hasFailed: Bool { file.hash != nil && opener.failed == file.hash }

  private var kind: String {
    String(words: file.isVideo ? .Words.filesVideo : .Words.filesPhoto)
  }
}

struct AudioRow: View {
  let file: SentFile
  let mine: Bool

  @Environment(FileShelf.self) private var shelf
  @ScaledMetric private var size = 36

  private var audio: AudioPlayer { shelf.audio }

  var body: some View {
    HStack(spacing: .space12) {
      Button {
        audio.toggle(file)
      } label: {
        ZStack {
          Icon(image: .play, size: 14)
            .offset(x: 1)
            .modifier(Swaps(isShown: !isPlaying))
          Icon(image: .pause, size: 14)
            .modifier(Swaps(isShown: isPlaying))
        }
        .foregroundStyle(mine ? .accent : .onAccent)
        .frame(width: min(size, 48), height: min(size, 48))
        .background(mine ? .onAccent : .accent, in: .circle)
        .contentShape(.circle.inset(by: -.space4))
      }
      .buttonStyle(.quietPress)
      .accessibilityLabel(isPlaying ? .Words.filesPause : .Words.filesPlay)
      track
      Text(SentFile.length(Int(at > 0 ? at : length)))
        .font(.lumkinNote)
        .monospacedDigit()
        .opacity(at > 0 || length > 0 ? 0.85 : 0)
    }
    .frame(minHeight: 44)
    .task { await audio.measure(file) }
    .onDisappear { audio.stop(file) }
  }

  private var track: some View {
    GeometryReader { room in
      ZStack(alignment: .leading) {
        Capsule().fill(mine ? .onAccentLine : .line)
        Capsule().fill(mine ? .onAccent : .accent).frame(width: room.size.width * share)
      }
      .frame(height: 3)
      .frame(maxHeight: .infinity)
      .contentShape(.rect)
      .gesture(
        DragGesture(minimumDistance: 4).onChanged { drag in
          audio.seek(file, to: length * min(max(drag.location.x / room.size.width, 0), 1))
        })
    }
    .frame(minWidth: 96, minHeight: 44)
    .accessibilityElement()
    .accessibilityLabel(file.shownName)
    .accessibilityValue(SentFile.length(Int(at)))
    .accessibilityAdjustableAction { way in
      audio.seek(file, to: min(max(at + (way == .increment ? 5 : -5), 0), length))
    }
  }

  private var isPlaying: Bool { audio.isPlaying(file) }

  private var at: TimeInterval { audio.at(file) }

  private var length: TimeInterval { audio.length(of: file) }

  private var share: CGFloat { length > 0 ? min(at / length, 1) : 0 }
}

struct SpokenWords: View {
  let file: SentFile
  let isWaiting: Bool
  let toggle: (_ toStart: Bool, _ change: @escaping () -> Void) -> Void

  @Environment(FileShelf.self) private var shelf

  var body: some View {
    if shelf.audio.couldNotPlay(file) { note(String(words: .Words.filesCouldNotPlay)) }
    if let words = file.words {
      LongWords(text: words, folds: (over: 5, to: 4), toggle: toggle)
    } else if let words = file.note(isWaiting: isWaiting) {
      note(words)
    }
  }

  private func note(_ words: String) -> some View {
    Text(words).font(.lumkinSmall).opacity(0.85)
  }
}

struct FileRow: View {
  let file: SentFile
  let isWaiting: Bool

  @Environment(FileShelf.self) private var shelf
  @Environment(FileOpener.self) private var opener
  @Environment(\.dynamicTypeSize) private var textSize
  @ScaledMetric private var tile = 36

  var body: some View {
    Button {
      opener.open(file, from: shelf.source)
    } label: {
      HStack(spacing: .space12) {
        Icon(image: file.isAudio ? .audioLines : .fileText, size: 18)
          .foregroundStyle(.ink2)
          .frame(width: min(tile, 48), height: min(tile, 48))
          .background(.bg, in: .rect(cornerRadius: .cornerControl))
          .overlay { if isOpening { Fetching() } }
        VStack(alignment: .leading, spacing: 0) {
          Text(file.shownName)
            .font(.lumkinSmall)
            .truncationMode(.middle)
          Text(hasFailed ? String(words: .Words.filesOpenAgain) : file.about(isWaiting: isWaiting))
            .font(.lumkinNote)
            .opacity(0.72)
        }
        .lineLimit(textSize.isAccessibilitySize ? 2 : 1)
      }
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.quietPress)
    .disabled(file.hash == nil)
    .accessibilityElement(children: .combine)
    .accessibilityHint(Text(.Words.filesOpensFile), isEnabled: file.hash != nil)
  }

  private var isOpening: Bool { file.hash != nil && opener.opening == file.hash }

  private var hasFailed: Bool { file.hash != nil && opener.failed == file.hash }
}

struct Turning: View {
  @State private var turns = false

  var body: some View {
    Circle()
      .trim(from: 0, to: 0.28)
      .stroke(KeptAppearance.colours.flame, style: StrokeStyle(lineWidth: 2, lineCap: .round))
      .rotationEffect(.degrees(turns ? 360 : 0))
      .animation(.linear(duration: .spin).repeatForever(autoreverses: false), value: turns)
      .onAppear { turns = true }
  }
}

struct Fetching: View {
  var body: some View {
    RoundedRectangle(cornerRadius: .cornerControl)
      .fill(.bg)
      .overlay {
        Turning().padding(.space8)
      }
  }
}

extension EnvironmentValues {
  @Entry var pictureSpace: Namespace.ID?
}

extension View {
  @ViewBuilder func grows(from id: String, in space: Namespace.ID?) -> some View {
    if let space { matchedTransitionSource(id: id, in: space) } else { self }
  }
}
