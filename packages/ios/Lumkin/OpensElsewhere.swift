import SwiftUI

extension CardPage {
  static let finishesSignIns = false

  func openElsewhere(_ link: URL, with openURL: OpenURLAction) async throws { openURL(link) }
}
