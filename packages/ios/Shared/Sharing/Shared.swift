import Foundation
import UniformTypeIdentifiers

struct Shared {
  var words = ""
  var link: SharedLink?
  private(set) var files: [PickedFile] = []
  private(set) var hasTooMany = false

  var text: String {
    [words.trimmed, link?.words ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  private mutating func add(_ file: @autoclosure () -> PickedFile?) {
    if files.count == PickedFile.most {
      hasTooMany = true
    } else if let file = file() {
      files.append(file)
    }
  }
}

extension Shared {
  init(_ items: [NSExtensionItem]) async {
    var said: [String] = []

    for item in items {
      let about = item.attributedContentText?.string.trimmed ?? ""
      var texts: [String] = []
      var url: URL?

      for shared in item.attachments ?? [] {
        if shared.fileType != nil {
          add(PickedFile(dropped: shared))
        } else if shared.canLoadObject(ofClass: URL.self) {
          let shared = await shared.load(URL.self)
          if let shared, shared.isFileURL { add(PickedFile(file: shared)) } else { url = shared }
        } else if let text = await shared.load(String.self) {
          texts.append(text)
        }
      }
      if let url, link == nil {
        link = SharedLink(url: url, title: texts.isEmpty && !about.isEmpty ? about : nil)
      } else if texts.isEmpty {
        texts.append(about)
      }
      said += texts
    }
    words = said.filter { !$0.isBlank }.joined(separator: "\n\n")
  }
}

extension NSItemProvider {
  fileprivate func load<Object: _ObjectiveCBridgeable & Sendable>(
    _ type: Object.Type
  ) async -> Object? where Object._ObjectiveCType: NSItemProviderReading {
    await withCheckedContinuation { found in
      _ = loadObject(ofClass: type) { object, _ in found.resume(returning: object) }
    }
  }
}
