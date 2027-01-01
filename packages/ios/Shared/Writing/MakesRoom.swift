import SwiftUI

struct MakesRoom: ViewModifier {
  let talking: Talking?
  let recorder: Recorder?

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var lift: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .offset(y: -lift)
      .onChange(of: room, initial: true) {
        withAnimation(still ? nil : room > 0 || talking?.phase == .letGo ? .arrive : .change) {
          lift = room
        }
      }
  }

  private var room: CGFloat {
    guard let talking, talking.shows(recorder), talking.bubbleHeight > 0 else { return 0 }

    return talking.bubbleHeight + .space16
  }
}
