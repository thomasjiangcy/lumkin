import SwiftUI

struct ClosesKeyboard: ViewModifier {
  @State private var isShown = false

  func body(content: Content) -> some View {
    content
      .scrollDismissesKeyboard(.interactively)
      .highPriorityGesture(
        TapGesture().onEnded { UIApplication.shared.closeKeyboard() }, isEnabled: isShown
      )
      .onReceive(changes(UIResponder.keyboardWillShowNotification)) { _ in isShown = true }
      .onReceive(changes(UIResponder.keyboardWillHideNotification)) { _ in isShown = false }
  }

  private func changes(_ name: Notification.Name) -> NotificationCenter.Publisher {
    NotificationCenter.default.publisher(for: name)
  }
}

extension UIApplication {
  func closeKeyboard() {
    sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
  }
}
