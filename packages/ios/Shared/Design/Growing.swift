import SwiftUI

@propertyWrapper struct Growing: DynamicProperty {
  @ScaledMetric private var size: CGFloat

  init(wrappedValue: CGFloat, relativeTo style: Font.TextStyle = .body) {
    _size = ScaledMetric(wrappedValue: wrappedValue, relativeTo: style)
  }

  var wrappedValue: CGFloat { size * ThisDevice.textScale }
}
