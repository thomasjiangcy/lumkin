import SwiftUI

struct Icon: View {
  let image: ImageResource

  @Growing private var size: CGFloat

  init(image: ImageResource, size: CGFloat) {
    self.image = image
    _size = Growing(wrappedValue: size)
  }

  var body: some View {
    Image(image)
      .resizable()
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}
