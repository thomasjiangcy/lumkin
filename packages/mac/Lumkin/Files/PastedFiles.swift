import AppKit
import UniformTypeIdentifiers

extension NSPasteboard {
  var hasFiles: Bool { !fileURLs.isEmpty || pictureType != nil }

  var files: [PickedFile] {
    let files = fileURLs
    if !files.isEmpty { return files.map(PickedFile.init(file:)) }
    guard let type = pictureType, let picture = data(forType: type),
      let kind = UTType(type.rawValue)
    else { return [] }

    let name = String(words: .Words.filesPhoto)
    return [
      PickedFile(name: name, type: kind, isPhoto: true) {
        let place = try placeAside(named: name).appendingPathExtension(for: kind)
        try picture.write(to: place)
        return place
      }
    ]
  }

  private var fileURLs: [URL] {
    readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
  }

  private var pictureType: PasteboardType? {
    let words = string(forType: .string)
    guard words == nil || words == string(forType: .URL) else { return nil }

    return types?.first { UTType($0.rawValue)?.conforms(to: .image) == true }
  }
}
