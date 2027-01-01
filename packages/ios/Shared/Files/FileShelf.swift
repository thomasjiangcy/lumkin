import AVFoundation
import ImageIO
import SwiftUI

@Observable final class FileShelf {
  let audio: AudioPlayer
  private(set) var shapes: [String: CGFloat] = [:]

  @ObservationIgnored let source: FileSource
  @ObservationIgnored private let small = NSCache<NSString, CGImage>()

  init(source: FileSource) {
    self.source = source
    audio = AudioPlayer(source: source)
    small.totalCostLimit = 100_000_000
  }

  func shape(of file: SentFile) -> CGFloat? {
    if let size = file.dimensions { return CGFloat(size.width) / CGFloat(size.height) }
    return file.hash.flatMap { shapes[$0] }
  }

  func smallPicture(of file: SentFile) -> CGImage? {
    file.hash.flatMap { small.object(forKey: $0 as NSString) }
  }

  func loadSmallPicture(of file: SentFile) async -> CGImage? {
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

  private func remember(_ picture: CGImage, of file: SentFile) {
    guard let hash = file.hash else { return }

    small.setObject(picture, forKey: hash as NSString, cost: picture.bytesPerRow * picture.height)

    let shape = CGFloat(picture.width) / CGFloat(picture.height)
    let growsTheThread = shape < 1
    withAnimation(growsTheThread || ThisDevice.reducesMotion ? nil : .change) {
      shapes[hash] = shape
    }
  }

  @concurrent nonisolated static func still(
    from asset: AVURLAsset, atLeast side: CGFloat
  ) async throws -> CGImage {
    let stills = AVAssetImageGenerator(asset: asset)
    stills.appliesPreferredTrackTransform = true
    stills.maximumSize = CGSize(width: side * 2, height: side * 2)
    return try await stills.image(at: .zero).image
  }

  static func still(from place: URL, atLeast side: CGFloat) async throws -> CGImage {
    try await still(from: AVURLAsset(url: place), atLeast: side)
  }

  @concurrent nonisolated static func read(_ file: URL, atLeast side: CGFloat) async throws
    -> CGImage
  {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      let size = PictureSize.of(source)
    else { throw CocoaError(.fileReadCorruptFile) }

    let longest = side * min(max(size.width, size.height) / min(size.width, size.height), 3)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: min(longest, max(size.width, size.height)),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw CocoaError(.fileReadCorruptFile) }
    return image
  }
}
