import SwiftUI

struct OpensNookLinks: ViewModifier {
  let address: ServerAddress
  let open: (NookPlace) -> Void

  func body(content: Content) -> some View {
    content.environment(
      \.openURL,
      OpenURLAction { link in
        guard let place = NookPlace(link, on: address) else { return .systemAction }

        open(place)
        return .handled
      })
  }
}
