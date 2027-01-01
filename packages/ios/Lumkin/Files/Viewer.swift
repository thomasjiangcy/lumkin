import AVKit
import SwiftUI

struct PictureViewer: View {
  let files: [SentFile]
  let first: Int
  let shape: CGFloat

  @Environment(FileShelf.self) private var shelf
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.accessibilityVoiceOverEnabled) private var isSpoken
  @Environment(\.dismiss) private var dismiss
  @State private var shown: Int
  @State private var place: ScrollPosition
  @State private var onPhone: [Int: URL] = [:]
  @State private var isBare = false
  @State private var isWhole = false

  init(files: [SentFile], first: Int, shape: CGFloat) {
    self.files = files
    self.first = first
    self.shape = shape
    _shown = State(initialValue: first)
    _place = State(initialValue: ScrollPosition(id: first))
  }

  var body: some View {
    NavigationStack {
      GeometryReader { room in
        ScrollView(.horizontal) {
          HStack(spacing: 0) {
            ForEach(files.indices, id: \.self) { index in
              Group {
                if files[index].isVideo {
                  VideoPage(
                    file: files[index], isNear: abs(index - shown) < 2, isShown: index == shown
                  ) {
                    onPhone[index] = $0
                  }
                  .padding(room.safeAreaInsets)
                } else {
                  PicturePage(
                    file: files[index], detail: detail(at: index), isWhole: isWhole,
                    tapped: { withAnimation(.change) { isBare.toggle() } }
                  ) { onPhone[index] = $0 }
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
        .modifier(Grows(pictureShape: growing(in: room.size), into: shape, size: room.size))
        .background(.terminal)
        .mask(alignment: .top) {
          Rectangle().frame(height: growing(in: room.size) == nil ? nil : room.size.width / shape)
        }
      }
      .ignoresSafeArea()
      .containerBackground(.clear, for: .navigation)
      .scrollEdgeEffectHidden()
      .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
      .toolbarVisibility(
        isBare && !file.isVideo && !isSpoken ? .hidden : .visible, for: .navigationBar
      )
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(role: .close) {
            withAnimation(.zoom) { isWhole = false }
            dismiss()
          }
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
    .statusBarHidden(isWhole)
    .task {
      guard (try? await Task.sleep(for: .milliseconds(100))) != nil else { return }
      withAnimation(.zoom) { isWhole = true }
      guard (try? await Task.sleep(for: .milliseconds(500))) != nil else { return }
      ShareSheet.getReady()
    }
    .presentationBackground(.clear)
    .environment(\.colorScheme, .dark)
  }

  @ViewBuilder private func share(_ shared: some Transferable) -> some View {
    if let small = shelf.smallPicture(of: file) {
      ShareLink(
        item: shared, preview: SharePreview(name, image: Image(decorative: small, scale: 1)))
    } else {
      ShareLink(item: shared, preview: SharePreview(name))
    }
  }

  private func growing(in room: CGSize) -> CGFloat? {
    let fits = room.width / shape <= room.height
    guard !isWhole, !still, shown == first, !file.isVideo, fits else { return nil }

    return shelf.shape(of: file)
  }

  private func detail(at index: Int) -> PicturePage.Detail? {
    index == shown ? .full : abs(index - shown) < 2 ? .screen : nil
  }

  private var file: SentFile { files[shown] }

  private var name: String {
    file.name ?? String(words: file.isVideo ? .Words.filesVideo : .Words.filesPhoto)
  }
}

extension Animation {
  fileprivate static let zoom = Animation.smooth(duration: 0.35)
}

private struct Grows: ViewModifier {
  let pictureShape: CGFloat?
  let into: CGFloat
  let size: CGSize

  func body(content: Content) -> some View {
    content.scaleEffect(scale).offset(y: lift)
  }

  private var scale: CGFloat {
    guard let pictureShape, size.height > 0 else { return 1 }

    let width = min(size.width, size.height * pictureShape)
    return max(size.width / width, size.width / into / (width / pictureShape))
  }

  private var lift: CGFloat {
    guard pictureShape != nil else { return 0 }
    return (size.width / into - size.height) / 2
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
  enum Detail: CGFloat {
    case screen = 1400
    case full = 3024
  }

  let file: SentFile
  let detail: Detail?
  let isWhole: Bool
  let tapped: () -> Void
  let isOnPhone: (URL) -> Void

  @Environment(FileShelf.self) private var shelf
  @State private var whole: CGImage?
  @State private var hasFailed = false

  var body: some View {
    ZStack {
      if let picture = whole ?? shelf.smallPicture(of: file) {
        Zoomable(picture: picture, isWhole: isWhole, tapped: tapped)
      } else {
        Color.clear.contentShape(.rect).onTapGesture(perform: tapped)
        if hasFailed {
          Text(.Words.filesCouldNotOpen).font(.lumkinLabel).foregroundStyle(.onTerminal)
        } else {
          Fetching().frame(width: 36, height: 36)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement()
    .accessibilityAddTraits(.isImage)
    .accessibilityLabel(file.name ?? String(words: .Words.filesPhoto))
    .task(id: detail) {
      guard let detail else { return whole = nil }

      do {
        let place = try await shelf.source.fetch(file)
        isOnPhone(place)
        if whole != nil && detail == .full { try await Task.sleep(for: .milliseconds(500)) }
        let read = try await FileShelf.read(place, atLeast: detail.rawValue)
        try Task.checkCancellation()
        whole = read
      } catch {
        hasFailed = !Task.isCancelled
      }
    }
  }
}

private struct VideoPage: View {
  let file: SentFile
  let isNear: Bool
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
        Image(decorative: still, scale: 1).resizable().scaledToFit()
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
    .onChange(of: isNear) { if !isNear { player = nil } }
    .onDisappear { player?.pause() }
  }
}

private struct Zoomable: UIViewRepresentable {
  let picture: CGImage
  let isWhole: Bool
  let tapped: () -> Void

  func makeUIView(context: Context) -> ZoomingPicture { ZoomingPicture(picture) }

  static func dismantleUIView(_ view: ZoomingPicture, coordinator: ()) { view.show(nil) }

  func updateUIView(_ view: ZoomingPicture, context: Context) {
    view.show(picture)
    view.tapped = tapped
    if !isWhole, view.zoomScale != 1 { view.setZoomScale(1, animated: true) }
  }
}

private final class ZoomingPicture: UIScrollView, UIScrollViewDelegate {
  var tapped: () -> Void = {}
  private let picture: UIImageView

  init(_ image: CGImage) {
    picture = UIImageView(image: UIImage(cgImage: image))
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

    let once = UITapGestureRecognizer(target: self, action: #selector(tap))
    once.require(toFail: twice)
    addGestureRecognizer(once)
  }

  func show(_ image: CGImage?) { picture.image = image.map { UIImage(cgImage: $0) } }

  @available(*, unavailable) required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    if zoomScale == 1, picture.frame.size != bounds.size {
      picture.frame = CGRect(origin: .zero, size: bounds.size)
      contentSize = bounds.size
    }
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }

  @objc private func tap() { tapped() }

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
