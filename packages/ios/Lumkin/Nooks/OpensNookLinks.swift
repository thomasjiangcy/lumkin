import SwiftUI

struct OpensNookLinks: ViewModifier {
  let openNooks: OpenNooks
  let address: ServerAddress

  func body(content: Content) -> some View {
    content.environment(
      \.openURL,
      OpenURLAction { link in
        guard let place = NookPlace(link, on: address) else { return .systemAction }

        openNooks.open(place)
        return .handled
      })
  }
}
