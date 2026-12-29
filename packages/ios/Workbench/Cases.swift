import SwiftUI

struct Case: Identifiable {
  let id: String
  let screen: AnyView

  init(_ id: String, _ screen: some View) {
    self.id = id
    self.screen = AnyView(screen)
  }
}

let cases =
  connectScreen + readingScreen + writing + recording + files + cards + reconnecting + notifications
  + nooks + sharing + letters
