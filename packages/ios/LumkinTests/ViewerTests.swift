import AVFoundation
import SwiftUI
import Testing

@testable import Lumkin

extension FileSource {
  fileprivate static func playing(
    _ video: @escaping @MainActor (SentFile) -> AVURLAsset?
  ) -> FileSource {
    let real = FileSource.lumkin(.nowhere, kept: .some())

    return FileSource(
      fetch: real.fetch, touched: real.touched, asset: video, upload: real.upload,
      transcribe: real.transcribe)
  }
}

@Suite(.serialized, .timeLimit(.minutes(1))) struct ViewerTests {
  @Test(arguments: [0, 1, 2]) func staysOnThePhotoYouOpened(first: Int) async throws {
    let files = (0..<3).map { SentFile(hash: "\($0)", mediaType: "image/png") }
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      PictureViewer(files: files, first: first, shape: 1).environment(shelf))

    for size in [
      CGSize(width: 390, height: 800), .init(width: 390, height: 500),
      .init(width: 700, height: 500),
    ] {
      window.frame = CGRect(origin: .zero, size: size)
      try await until("It shows photo \(first + 1) at \(size)") {
        window.layoutIfNeeded()
        guard let pages = window.pages else { return false }
        return pages.bounds.width == size.width
          && pages.contentOffset.x == CGFloat(first) * size.width
      }
      try await Task.sleep(for: .milliseconds(300))
      #expect(window.pages?.contentOffset.x == CGFloat(first) * size.width)
    }
  }

  @Test func opensOnThePhotoYouPressed() async throws {
    let files = (0..<3).map { SentFile(hash: "\($0)", mediaType: "image/png") }
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      PictureViewer(files: files, first: 1, shape: 1).environment(shelf))

    try await until("The photos show") { window.pages != nil }
    let pages = try #require(window.pages)
    var places: Set<CGFloat> = []
    for _ in 1...60 {
      try await Task.sleep(for: .milliseconds(10))
      places.insert(pages.layer.presentation()?.bounds.minX ?? pages.contentOffset.x)
    }
    #expect(places == [pages.bounds.width])
  }

  @Test func hidesTheClockBehindAPicture() async throws {
    let photo = SentFile(hash: "photo", mediaType: "image/png", name: "dusk.png")
    let shelf = FileShelf(source: .lumkin(.nowhere, kept: .some()))
    let window = try shown(
      Color.clear.fullScreenCover(isPresented: .constant(true)) {
        PictureViewer(files: [photo], first: 0, shape: 1).environment(shelf)
      })

    try await until("The clock is hidden") {
      window.windowScene?.statusBarManager?.isStatusBarHidden == true
    }
    #expect(window.button("Share…") != nil)
    window.rootViewController?.dismiss(animated: false)
  }

  @Test func letsGoOfVideosYouHavePassed() async throws {
    let files = (0..<6).map { SentFile(hash: "\($0)", mediaType: "video/mp4") }
    var opened: [() -> AVURLAsset?] = []
    let source = FileSource.playing { file in
      let asset = AVURLAsset(url: URL(filePath: "/nowhere/\(file.hash ?? "").mp4"))
      opened.append { [weak asset] in asset }
      return asset
    }
    let window = try shown(
      PictureViewer(files: files, first: 0, shape: 1).environment(FileShelf(source: source)))

    try await until("The videos show") { window.pages != nil }
    try await Task.sleep(for: .milliseconds(500))
    for place in 1..<files.count { try await window.turn(to: place) }
    try await until("Only those near are left") { opened.count { $0() != nil } <= 2 }
  }

  @Test func sharesAPictureWithoutWaiting() async throws {
    let kept = KeptFiles.some()
    let photo = SentFile(hash: "photo", mediaType: "image/png", name: "dusk.png")
    let drawn = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
    let size = CGSize(width: 80, height: 60)
    try UIGraphicsImageRenderer(size: size).pngData { $0.fill(CGRect(origin: .zero, size: size)) }
      .write(to: drawn)
    try kept.keep(drawn, at: kept.place(for: photo, hash: "photo"))

    let shelf = FileShelf(source: .lumkin(.nowhere, kept: kept))
    let window = try shown(PictureViewer(files: [photo], first: 0, shape: 1).environment(shelf))
    try await until("The picture shows") {
      window.says("dusk.png") && window.button("Share…") != nil
    }
    try await Task.sleep(for: .milliseconds(500))

    var waits: [Duration] = []
    for _ in 1...2 {
      let pressed = ContinuousClock.now
      try #require(window.button("Share…") as? UIControl).sendActions(for: .touchUpInside)
      try await until("The share card shows") { window.isSharing }
      waits.append(ContinuousClock.now - pressed)
      window.rootViewController?.dismiss(animated: false)
      try await until("The share card is gone") { !window.isSharing }
    }
    #expect(waits[1] < .seconds(1.5))
  }
}

extension UIView {
  fileprivate func turn(to place: Int) async throws {
    let pages = try #require(pages)
    let start = CGPoint(x: CGFloat(place) * pages.bounds.width, y: pages.contentOffset.y)

    pages.setContentOffset(start, animated: true)
    try await until("It has turned to \(place + 1)") { pages.contentOffset.x == start.x }
    try await Task.sleep(for: .milliseconds(100))
  }

  fileprivate var pages: UIScrollView? {
    if let scroll = self as? UIScrollView, scroll.contentSize.width > scroll.bounds.width * 2 {
      return scroll
    }
    return subviews.lazy.compactMap(\.pages).first
  }
}

extension UIWindow {
  fileprivate var isSharing: Bool {
    sequence(first: rootViewController, next: { $0?.presentedViewController })
      .contains { ($0 as? UIActivityViewController)?.viewIfLoaded?.window != nil }
  }
}
