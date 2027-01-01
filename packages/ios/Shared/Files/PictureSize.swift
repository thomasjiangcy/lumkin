import Foundation
import ImageIO

nonisolated enum PictureSize {
  static func of(_ place: URL) -> CGSize? {
    CGImageSourceCreateWithURL(place as CFURL, nil).flatMap(of)
  }

  static func of(_ source: CGImageSource) -> CGSize? {
    guard
      let about = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = about[kCGImagePropertyPixelWidth] as? CGFloat,
      let height = about[kCGImagePropertyPixelHeight] as? CGFloat, min(width, height) > 0
    else { return nil }
    let isOnItsSide = (about[kCGImagePropertyOrientation] as? Int ?? 1) > 4

    return isOnItsSide
      ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
  }
}
