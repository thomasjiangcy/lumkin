import AVFoundation
import ImageIO
import UniformTypeIdentifiers

private actor OneAtATime {
  func usable(_ place: URL, isPhoto: Bool) -> URL { PreparedFile.usable(place, isPhoto: isPhoto) }
}

nonisolated struct PreparedFile {
  let place: URL
  let file: SentFile

  private static let shown: Set<UTType> = [.png, .jpeg, .gif, .webP]
  private static let oneAtATime = OneAtATime()
  private static let largestSeen = 5 * 1024 * 1024

  @concurrent static func make(from place: URL, isPhoto: Bool) async throws -> PreparedFile {
    let place = await oneAtATime.usable(place, isPhoto: isPhoto)
    let type = UTType(filenameExtension: place.pathExtension)
    let file = SentFile(
      mediaType: type?.preferredMIMEType ?? "application/octet-stream", size: try size(of: place),
      name: place.lastPathComponent, dimensions: await dimensions(of: place, type))

    return PreparedFile(place: place, file: file)
  }

  func discard() {
    try? FileManager.default.removeItem(at: place.deletingLastPathComponent())
  }

  private static func size(of place: URL) throws -> Int {
    try place.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
  }

  fileprivate static func usable(_ place: URL, isPhoto: Bool) -> URL {
    guard let type = UTType(filenameExtension: place.pathExtension), type.conforms(to: .image),
      type != .svg
    else { return place }
    let isTooLarge = type != .gif && ((try? size(of: place)) ?? 0) > largestSeen
    let isUnseen = !shown.contains(type)
    guard isPhoto ? isTooLarge || isUnseen : isOneHEIC(place, type) else { return place }

    let picture = place.deletingPathExtension().appendingPathExtension("sent.jpg")
    let sides: [CGFloat] = isPhoto ? [4000, 3000, 2000] : [8000]

    for side in sides where write(place, as: picture, longest: side) {
      if !isPhoto || ((try? size(of: picture)) ?? 0) <= largestSeen { break }
    }
    let named = place.deletingPathExtension().appendingPathExtension("jpg")
    guard FileManager.default.fileExists(atPath: picture.path(percentEncoded: false)),
      (try? FileManager.default.removeItem(at: place)) != nil,
      (try? FileManager.default.moveItem(at: picture, to: named)) != nil
    else { return place }
    return named
  }

  private static func isOneHEIC(_ place: URL, _ type: UTType) -> Bool {
    guard [.heic, .heif].contains(type) else { return false }
    return CGImageSourceCreateWithURL(place as CFURL, nil).map(CGImageSourceGetCount) == 1
  }

  private static func write(_ place: URL, as picture: URL, longest side: CGFloat) -> Bool {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: side,
    ]
    guard let source = CGImageSourceCreateWithURL(place as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
      let file = CGImageDestinationCreateWithURL(
        picture as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { return false }

    CGImageDestinationAddImage(
      file, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    return CGImageDestinationFinalize(file)
  }

  private static func dimensions(of place: URL, _ type: UTType?) async -> SentFile.Dimensions? {
    if type?.conforms(to: .movie) == true {
      let track = try? await AVURLAsset(url: place).loadTracks(withMediaType: .video).first
      guard let (size, turn) = try? await track?.load(.naturalSize, .preferredTransform) else {
        return nil
      }
      let turned = CGRect(origin: .zero, size: size).applying(turn)
      return SentFile.Dimensions(turned.size)
    }
    guard type?.conforms(to: .image) == true, let size = PictureSize.of(place) else { return nil }
    return SentFile.Dimensions(size)
  }
}

nonisolated extension SentFile.Dimensions {
  fileprivate init?(_ size: CGSize) {
    let (width, height) = (Int(abs(size.width).rounded()), Int(abs(size.height).rounded()))
    guard width > 0, height > 0 else { return nil }
    self.init(width: width, height: height)
  }
}
