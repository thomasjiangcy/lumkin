import SwiftUI

struct Case: Identifiable {
  let id: String
  let screen: AnyView
  let settles: Int

  init(_ id: String, settles: Int = 300, _ screen: some View) {
    self.id = id
    self.settles = settles
    self.screen = AnyView(screen)
  }
}

let cases =
  connecting + reading + writing + files + recording + letters + cards + nooks + notifications
  + settings + updating
