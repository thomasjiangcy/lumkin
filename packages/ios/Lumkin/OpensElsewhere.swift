import SwiftUI

extension CardPage {
  static let finishesSignIns = false
  static let openElsewhere: OpensElsewhere = {
    _, link, openURL in openURL(link)
  }
}
