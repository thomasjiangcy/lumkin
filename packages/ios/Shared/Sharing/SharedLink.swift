import Foundation

struct SharedLink {
  let url: URL
  var title: String?

  var place: String { url.host() ?? url.absoluteString }

  var words: String { [title, url.absoluteString].compactMap(\.self).joined(separator: "\n") }
}
