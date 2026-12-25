import SwiftUI

struct PressPlace: UIGestureRecognizerRepresentable {
  let pressed: (CGPoint) -> Void

  func makeUIGestureRecognizer(context: Context) -> TouchWatcher { TouchWatcher() }

  func updateUIGestureRecognizer(_ watcher: TouchWatcher, context: Context) {
    watcher.pressed = pressed
  }
}

final class TouchWatcher: UIGestureRecognizer {
  var pressed: (CGPoint) -> Void = { _ in }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first { pressed(touch.location(in: nil)) }
    state = .failed
  }
}
