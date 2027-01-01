import AVFoundation
import SwiftUI

func sample(_ name: String, _ type: String) -> URL? {
  Bundle.main.url(forResource: name, withExtension: type)
}

func picture(_ name: String) -> CGImage? {
  guard let place = sample(name, "jpg"),
    let source = CGImageSourceCreateWithURL(place as CFURL, nil)
  else { return nil }
  return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

extension FileSource {
  private static func place(of file: SentFile) -> URL? {
    switch file.hash {
    case let hash? where hash.hasPrefix("chime"): sample("chime", "m4a")
    case let hash? where hash.hasPrefix("/"): URL(filePath: hash)
    case let hash?: ["jpg", "png", "mp4", "pdf", "txt"].compactMap { sample(hash, $0) }.first
    case nil: nil
    }
  }

  static let bundled = FileSource { file in
    guard let place = place(of: file) else { throw CocoaError(.fileNoSuchFile) }
    return place
  } touched: { file in
    let place = URL.temporaryDirectory.appending(path: file.name)
    try Data("# Karuizawa\n\n- The Prince, a five-minute walk\n- Hotel Cypress, by bus\n".utf8)
      .write(to: place)
    return place
  } asset: { file in
    place(of: file).map { AVURLAsset(url: $0) }
  } upload: { prepared, told in
    for step in 1...8 {
      try await Task.sleep(for: .milliseconds(200))
      told(Double(step) / 8)
    }
    let place = URL.temporaryDirectory.appending(
      path: "\(UUID().uuidString)-\(prepared.place.lastPathComponent)")
    try FileManager.default.copyItem(at: prepared.place, to: place)
    var file = prepared.file
    file.hash = place.path(percentEncoded: false)
    return file
  } transcribe: { _ in
    SentFile.Transcript(missing: "unavailable")
  }

  static let stuck = FileSource { _ in
    try await Task.sleep(for: .seconds(3600))
    throw CocoaError(.fileNoSuchFile)
  } touched: { _ in
    try await Task.sleep(for: .seconds(3600))
    throw CocoaError(.fileNoSuchFile)
  } asset: { _ in
    nil
  } upload: { prepared, _ in
    prepared.file
  } transcribe: { _ in
    SentFile.Transcript(missing: "unavailable")
  }
}

func attached(_ id: String, _ state: Attached.State = .ready) -> Attached {
  switch id {
  case "dusk", "larches":
    Attached(
      id: id, name: "\(id).jpg", about: "", photo: picture(id), isPicture: true, state: state)
  case "steps":
    Attached(
      id: id, name: "onsen-walk.mov", about: "1:35 · 4.2 MB", photo: picture("larches"),
      isPicture: true, isVideo: true, state: state)
  default: Attached(id: id, name: "hotel-quote.pdf", about: "PDF · 184 KB", state: state)
  }
}
