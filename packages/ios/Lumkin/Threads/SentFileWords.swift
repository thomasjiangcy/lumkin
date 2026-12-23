import Foundation

nonisolated extension SentFile {
  var isAudio: Bool { mediaType.hasPrefix("audio/") }

  var isVideo: Bool { mediaType.hasPrefix("video/") }

  var shownName: String {
    name ?? (isAudio ? "Audio" : isVideo ? "Video" : "Untitled")
  }

  var about: String {
    let size = hash == nil ? "not downloaded" : size.map(Self.words(forBytes:))
    return [kind, size].compactMap(\.self).joined(separator: " · ")
  }

  private var kind: String {
    if let seconds { return Self.length(seconds) }
    if mediaType == "application/pdf" { return "PDF" }
    if let name, let dot = name.lastIndex(of: ".") {
      return name[name.index(after: dot)...].uppercased()
    }
    return mediaType.hasPrefix("text/") ? "Text" : "File"
  }

  static func length(_ seconds: Int) -> String {
    Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond))
  }

  private static func words(forBytes bytes: Int) -> String {
    switch bytes {
    case ..<1000: "\(bytes) B"
    case ..<1_000_000: "\(Int((Double(bytes) / 1000).rounded())) KB"
    default:
      "\((Double(bytes) / 1_000_000).formatted(.number.precision(.fractionLength(bytes < 10_000_000 ? 1 : 0)).grouping(.never))) MB"
    }
  }
}
