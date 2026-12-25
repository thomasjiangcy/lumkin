import SwiftUI

extension View {
  func followsLanguage() -> some View { modifier(FollowsLanguage()) }
}

private struct FollowsLanguage: ViewModifier {
  func body(content: Content) -> some View {
    content.environment(\.locale, Language.locale)
  }
}
