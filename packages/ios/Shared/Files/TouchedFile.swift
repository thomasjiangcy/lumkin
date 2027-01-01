import Foundation

nonisolated struct TouchedFile: Equatable {
  let thread: String
  let event: String
  let path: String
  var added: Int?
  var removed: Int?

  var name: String { path.lastPart }
}

nonisolated extension String {
  var lastPart: String {
    split(whereSeparator: { "/\\".contains($0) }).last.map(String.init) ?? self
  }
}
