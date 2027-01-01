import SwiftUI

struct Stamp: View {
  static let size = CGSize(width: 50, height: 56)

  let paper: Color
  let isSent: Bool

  var body: some View {
    ZStack(alignment: .topLeading) {
      Rectangle().fill(.stamp2)
      Rectangle().stroke(
        paper, style: StrokeStyle(lineWidth: 4.4, lineCap: .round, dash: [0, 6.235]))
      Rectangle().fill(.stamp).frame(width: 37, height: 43)
        .offset(x: 6.5, y: 6.5)
      Image(.flame).resizable().accessibilityHidden(true)
        .frame(width: 32.6, height: 32.6).offset(x: 8.6, y: 9.6)
      if isSent {
        Postmark()
          .stroke(.ink, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
          .opacity(0.72)
          .transition(.scale(scale: 1.5).combined(with: .opacity))
      }
    }
    .frame(width: Self.size.width, height: Self.size.height)
    .accessibilityHidden(true)
  }
}

nonisolated private struct Postmark: Shape {
  func path(in rect: CGRect) -> Path {
    var path = Path()

    for radius in [13, 8.5] {
      path.addEllipse(
        in: CGRect(x: 8 - radius, y: 42 - radius, width: radius * 2, height: radius * 2))
    }
    for y in [35.0, 41, 47] {
      path.move(to: CGPoint(x: 23, y: y))
      for (x, bend) in [(31.0, -3.0), (39, 3), (47, -3)] {
        path.addQuadCurve(
          to: CGPoint(x: x, y: y), control: CGPoint(x: x - 4, y: y + bend))
      }
    }
    return path.applying(
      CGAffineTransform(translationX: 14, y: 40).rotated(by: -.pi / 20)
        .translatedBy(x: -14, y: -40))
  }
}
