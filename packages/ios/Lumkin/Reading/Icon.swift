import SwiftUI

struct Icon: View {
  let image: ImageResource

  @ScaledMetric private var size: CGFloat

  init(image: ImageResource, size: CGFloat) {
    self.image = image
    _size = ScaledMetric(wrappedValue: size)
  }

  var body: some View {
    Image(image)
      .resizable()
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}
