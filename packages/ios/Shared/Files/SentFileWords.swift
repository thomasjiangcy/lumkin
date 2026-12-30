import Foundation

private typealias Words = LocalizedStringResource.Words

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
    guard let transcript else {
      return isWaiting && recorded == true ? String(words: Words.filesListening) : nil
    }
    if transcript.text != nil { return words == nil ? String(words: Words.filesNoWords) : nil }
    if transcript.missing == "not-connected" { return String(words: Words.filesNotListened) }
    if let until = transcript.until, until > clock.now {
      return String(words: Words.filesCannotListenUntil(time: clock.time(until)))
    }
    return String(
      words: transcript.missing == "used-up" && transcript.until == nil
        ? Words.filesLimitReached : Words.filesCouldNotListen)
  }

  var shownName: String {
    name
      ?? String(
        words: isAudio
          ? Words.filesAudio : isVideo ? Words.filesVideo : Words.filesUntitled)
  }

  func about(isWaiting: Bool) -> String {
    guard hash == nil else { return kindAndSize }
    let state =
      isWaiting && awaited == true ? Words.filesDownloading : Words.filesNotDownloaded
    return "\(kind) · \(String(words: state))"
  }

  var kindAndSize: String {
    [kind, size.map(Self.words(forBytes:))].compactMap(\.self).joined(separator: " · ")
  }

  private var kind: String {
    if let seconds { return Self.length(seconds) }
    if mediaType == "application/pdf" { return "PDF" }
    if let name, let dot = name.lastIndex(of: ".") {
      return name[name.index(after: dot)...].uppercased()
    }
    return String(
      words: mediaType.hasPrefix("text/") ? Words.filesText : Words.filesFile)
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
