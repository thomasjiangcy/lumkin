import Foundation

nonisolated struct ConnectLink: Equatable {
  let address: ServerAddress
  let code: String

  init?(_ text: String) {
    let link = text.trimmingCharacters(in: .whitespacesAndNewlines)

    guard
      let address = ServerAddress(link),
      let code = URLComponents(string: link)?.fragment,
      code.wholeMatch(of: /[A-Za-z0-9_-]{43}/) != nil
    else { return nil }

    self.address = address
    self.code = code
  }
}
