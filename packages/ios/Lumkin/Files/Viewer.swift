import AVKit
import SwiftUI

struct PictureViewer: View {
  let files: [SentFile]

  @Environment(FileShelf.self) private var shelf
  @Environment(\.dismiss) private var dismiss
  @State private var shown: Int
  @State private var place: ScrollPosition
  @State private var onPhone: [Int: URL] = [:]

  init(files: [SentFile], first: Int) {
    self.files = files
    _shown = State(initialValue: first)
    _place = State(initialValue: ScrollPosition(id: first))
  }

  var body: some View {
    NavigationStack {
      ZStack {
        Rectangle().fill(.terminal)
        GeometryReader { room in
          ScrollView(.horizontal) {
            HStack(spacing: 0) {
              ForEach(files.indices, id: \.self) { index in
                Group {
                  if files[index].isVideo {
                    VideoPage(file: files[index], isShown: index == shown) {
                      onPhone[index] = $0
                    }
                    .padding(room.safeAreaInsets)
                  } else {
                    PicturePage(file: files[index], isNear: abs(index - shown) < 2) {
                      onPhone[index] = $0
                    }
                  }
                }
                .frame(width: room.size.width, height: room.size.height)
              }
            }
            .scrollTargetLayout()
          }
          .scrollTargetBehavior(.paging)
          .scrollPosition($place)
          .scrollIndicators(.hidden)
          .onScrollPhaseChange { before, now, scroll in
            guard before != .idle, now == .idle, room.size.width > 0 else { return }

            let page = Int((scroll.geometry.contentOffset.x / room.size.width).rounded())
            shown = min(max(page, 0), files.count - 1)
          }
          .onChange(of: room.size, initial: true) {
            Task { place.scrollTo(id: shown) }
          }
        }
      }
      .ignoresSafeArea()
      .scrollEdgeEffectHidden()
      .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(role: .close) { dismiss() }
        }
        if files.count > 1 {
          ToolbarItem(placement: .principal) {
            Text(.Words.filesPlace(at: "\(shown + 1)", total: "\(files.count)"))
              .font(.lumkinLabel)
              .monospacedDigit()
              .foregroundStyle(.onTerminal)
              .padding(.horizontal, .space12)
              .padding(.vertical, .space4)
              .background(.terminal.opacity(0.55), in: .capsule)
          }
        }
        ToolbarItem(placement: .primaryAction) {
          if let place = onPhone[shown] {
            share(place)
          } else {
            share(SharedPicture(file: file, source: shelf.source))
          }
        }
      }
    }
    .preferredColorScheme(.dark)
  }

  @ViewBuilder private func share(_ shared: some Transferable) -> some View {
    if let small = shelf.smallPicture(of: file) {
      ShareLink(item: shared, preview: SharePreview(name, image: Image(uiImage: small)))
    } else {
      ShareLink(item: shared, preview: SharePreview(name))
    }
  }

  private var file: SentFile { files[shown] }

  private var name: String {
    file.name ?? String(words: file.isVideo ? .Words.filesVideo : .Words.filesPhoto)
  }
}

private nonisolated struct SharedPicture: Transferable {
  let file: SentFile
  let source: FileSource

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(exportedContentType: .image) {
      SentTransferredFile(try await $0.source.fetch($0.file))
    }
    .exportingCondition { !$0.file.isVideo }
    FileRepresentation(exportedContentType: .movie) {
      SentTransferredFile(try await $0.source.fetch($0.file))
    }
    .exportingCondition { $0.file.isVideo }
  }
}

private struct PicturePage: View {
  let file: SentFile
  let isNear: Bool
  let isOnPhone: (URL) -> Void

  @Environment(FileShelf.self) private var shelf
  @State private var whole: UIImage?
  @State private var hasFailed = false

  var body: some View {
    ZStack {
      if let picture = whole ?? shelf.smallPicture(of: file) {
        Zoomable(picture: picture)
      } else if hasFailed {
        Text(.Words.filesCouldNotOpen).font(.lumkinLabel).foregroundStyle(.onTerminal)
      } else {
        Fetching().frame(width: 36, height: 36)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement()
    .accessibilityAddTraits(.isImage)
    .accessibilityLabel(file.name ?? String(words: .Words.filesPhoto))
    .task(id: isNear) {
      guard isNear else { return whole = nil }

      do {
        let place = try await shelf.source.fetch(file)
        isOnPhone(place)
        whole = try await FileShelf.read(place, atLeast: 3000)
      } catch {
        hasFailed = !Task.isCancelled
      }
    }
  }
}

private struct VideoPage: View {
  let file: SentFile
  let isShown: Bool
  let isOnPhone: (URL) -> Void

  @Environment(FileShelf.self) private var shelf
  @State private var player: AVPlayer?

  var body: some View {
    ZStack {
      if player?.currentItem?.status == .failed {
        Text(.Words.filesCouldNotPlay).font(.lumkinLabel).foregroundStyle(.onTerminal)
      } else if let player {
        VideoPlayer(player: player)
      } else if let still = shelf.smallPicture(of: file) {
        Image(uiImage: still).resizable().scaledToFit()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .onChange(of: isShown, initial: true) {
      if isShown {
        if player == nil {
          let asset = shelf.source.asset(file)
          player = asset.map { AVPlayer(playerItem: AVPlayerItem(asset: $0)) }
          if let asset, asset.url.isFileURL { isOnPhone(asset.url) }
        }
        player?.play()
      } else {
        player?.pause()
      }
    }
    .onDisappear { player?.pause() }
  }
}

private struct Zoomable: UIViewRepresentable {
  let picture: UIImage

  func makeUIView(context: Context) -> ZoomingPicture { ZoomingPicture(picture) }

  func updateUIView(_ view: ZoomingPicture, context: Context) { view.show(picture) }
}

private final class ZoomingPicture: UIScrollView, UIScrollViewDelegate {
  private let picture: UIImageView

  init(_ image: UIImage) {
    picture = UIImageView(image: image)
    super.init(frame: .zero)
    picture.contentMode = .scaleAspectFit
    picture.isUserInteractionEnabled = true
    addSubview(picture)
    delegate = self
    maximumZoomScale = 4
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never

    let twice = UITapGestureRecognizer(target: self, action: #selector(lookCloser))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }

  func show(_ image: UIImage) { picture.image = image }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    if zoomScale == 1, picture.frame.size != bounds.size {
      picture.frame = CGRect(origin: .zero, size: bounds.size)
      contentSize = bounds.size
    }
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }

  @objc private func lookCloser(_ tap: UITapGestureRecognizer) {
    guard zoomScale == 1 else { return setZoomScale(1, animated: true) }

    let point = tap.location(in: picture)
    let size = CGSize(width: bounds.width / 2.5, height: bounds.height / 2.5)

    zoom(
      to: CGRect(
        x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width,
        height: size.height), animated: true)
  }
}
