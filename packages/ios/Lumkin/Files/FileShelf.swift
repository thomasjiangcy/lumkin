import AVFoundation
import ImageIO
import SwiftUI

@Observable final class FileShelf {
  let audio: AudioPlayer
  private(set) var shapes: [String: CGFloat] = [:]

  @ObservationIgnored let source: FileSource
  @ObservationIgnored private let small = NSCache<NSString, UIImage>()

  init(source: FileSource) {
    self.source = source
    audio = AudioPlayer(source: source)
    small.totalCostLimit = 100_000_000
  }

  func shape(of file: SentFile) -> CGFloat? {
    if let size = file.dimensions { return CGFloat(size.width) / CGFloat(size.height) }
    return file.hash.flatMap { shapes[$0] }
  }

  func smallPicture(of file: SentFile) -> UIImage? {
    file.hash.flatMap { small.object(forKey: $0 as NSString) }
  }

  func loadSmallPicture(of file: SentFile) async -> UIImage? {
    if let known = smallPicture(of: file) { return known }

    for wait in [1, 2, 4, 8, 16] {
      if let picture = try? await source.picture(of: file, atLeast: 800) {
        remember(picture, of: file)
        return picture
      }
      do { try await Task.sleep(for: .seconds(wait)) } catch { return nil }
    }
    return nil
  }

  private func remember(_ picture: UIImage, of file: SentFile) {
    guard let hash = file.hash else { return }

    let size = picture.size
    small.setObject(picture, forKey: hash as NSString, cost: Int(size.width * size.height) * 4)
    guard size.height > 0 else { return }

    let shape = size.width / size.height
    let growsTheThread = shape < 1
    withAnimation(growsTheThread || UIAccessibility.isReduceMotionEnabled ? nil : .change) {
      shapes[hash] = shape
    }
  }

  @concurrent nonisolated static func still(
    from asset: AVURLAsset, atLeast side: CGFloat
  ) async throws -> UIImage {
    let stills = AVAssetImageGenerator(asset: asset)
    stills.appliesPreferredTrackTransform = true
    stills.maximumSize = CGSize(width: side * 2, height: side * 2)
    return UIImage(cgImage: try await stills.image(at: .zero).image)
  }

  static func still(from place: URL, atLeast side: CGFloat) async throws -> UIImage {
    try await still(from: AVURLAsset(url: place), atLeast: side)
  }

  @concurrent nonisolated static func read(_ file: URL, atLeast side: CGFloat) async throws
    -> UIImage
  {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      let size = PictureSize.of(source)
    else { throw CocoaError(.fileReadCorruptFile) }

    let longest = side * min(max(size.width, size.height) / min(size.width, size.height), 3)
    if max(size.width, size.height) <= longest,
      let whole = await UIImage(contentsOfFile: file.path)?.byPreparingForDisplay()
    {
      return whole
    }

    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: longest,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw CocoaError(.fileReadCorruptFile) }
    return UIImage(cgImage: image)
  }
}
