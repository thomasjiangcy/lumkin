import SwiftUI

struct CloseButton: View {
  let close: () -> Void

  var body: some View {
    Button(action: close) { Icon(image: .X, size: 16).padding(.space4) }
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .keyboardShortcut(.cancelAction)
      .accessibilityLabel(.Words.buttonsClose)
      .help(Text(.Words.buttonsClose))
  }
}

struct SizedSheet: ViewModifier {
  let height: CGFloat

  func body(content: Content) -> some View {
    content
      .frame(width: 440, height: height)
      .presentationBackground(.surface)
      .tint(.ink)
  }
}
