import SwiftUI

struct Hold: UIGestureRecognizerRepresentable {
  let isEnabled: Bool
  let held: (_ corner: CGPoint) -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> OverButtons { OverButtons() }

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.minimumPressDuration = 0.25
    hold.delegate = context.coordinator
    return hold
  }

  func updateUIGestureRecognizer(_ hold: UILongPressGestureRecognizer, context: Context) {
    hold.isEnabled = isEnabled
  }

  func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
    guard hold.state == .began else { return }

    let (here, inside) = (context.converter.location(in: .global), context.converter.localLocation)
    held(CGPoint(x: here.x - inside.x, y: here.y - inside.y))
  }

  final class OverButtons: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizer(
      _ hold: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { !(other is UIPanGestureRecognizer) }
  }
}
