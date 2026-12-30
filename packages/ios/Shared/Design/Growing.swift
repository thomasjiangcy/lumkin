import SwiftUI

@propertyWrapper struct Growing: DynamicProperty {
  @Environment(\.keepsSize) private var keepsSize
  @ScaledMetric private var size: CGFloat

  init(wrappedValue: CGFloat, relativeTo style: Font.TextStyle = .body) {
    _size = ScaledMetric(wrappedValue: wrappedValue, relativeTo: style)
  }

  var wrappedValue: CGFloat { keepsSize ? size : size * ThisDevice.textScale }
}

extension EnvironmentValues {
  @Entry fileprivate var keepsSize = false
}

extension View {
  func keepsSize() -> some View { dynamicTypeSize(.large).environment(\.keepsSize, true) }
}
