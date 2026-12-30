import AppKit
import UniformTypeIdentifiers

extension NSPasteboard {
  static func dropped(_ items: [NSItemProvider], upTo room: Int) -> ([PickedFile], count: Int) {
    let files = NSPasteboard(name: .drag).files
    if files.isEmpty { return PickedFile.dropped(items, upTo: room) }
    return (Array(files.prefix(room)), files.count)
  }

  var mayHaveFiles: Bool { types?.contains(.fileURL) == true || pictureType != nil }

  var files: [PickedFile] {
    let files = fileURLs
    if !files.isEmpty { return files.map(PickedFile.init(file:)) }
    guard !hasWords, let type = pictureType, let picture = data(forType: type),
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
    let files =
      readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
    return (files ?? []).map { (try? URL(resolvingAliasFileAt: $0)) ?? $0 }
  }

  private var pictureType: PasteboardType? {
    types?.first { UTType($0.rawValue)?.conforms(to: .image) == true }
  }

  private var hasWords: Bool {
    let blank = CharacterSet.whitespacesAndNewlines.union(["\u{FFFC}"])
    let words = string(forType: .string)?.trimmingCharacters(in: blank) ?? ""
    let link = string(forType: .URL).flatMap { URL(string: $0) }
    return !words.isEmpty && (link == nil || URL(string: words) != link)
  }
}
