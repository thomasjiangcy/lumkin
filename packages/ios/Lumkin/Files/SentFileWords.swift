import Foundation

nonisolated extension SentFile {
  var isAudio: Bool { mediaType.hasPrefix("audio/") }

  var isVideo: Bool { mediaType.hasPrefix("video/") }

  var isPicture: Bool {
    guard hash != nil else { return false }
    return isVideo || ["image/png", "image/jpeg", "image/gif", "image/webp"].contains(mediaType)
  }

  var words: String? {
    transcript?.text.flatMap { $0.isEmpty ? nil : $0 }
  }

  func note(isWaiting: Bool, clock: Clock = Clock()) -> String? {
    guard isAudio || isVideo else { return nil }
    guard let transcript else { return isWaiting && recorded == true ? "Listening…" : nil }

    if transcript.text != nil { return words == nil ? "No words in this" : nil }
    if transcript.missing == "not-connected" { return "Not listened to yet" }
    if let until = transcript.until, until > clock.now {
      return "Can't listen until \(clock.time(until))"
    }
    return transcript.missing == "used-up" && transcript.until == nil
      ? "Limit reached" : "Couldn't be listened to"
  }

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
