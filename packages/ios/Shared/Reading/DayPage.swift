import SwiftUI

struct DayPage: View {
  let weekday: String
  let day: String
  let paper: Color
  let isSent: Bool

  var body: some View {
    let page = RoundedRectangle(cornerRadius: .cornerControl)

    ZStack(alignment: .top) {
      Rectangle().fill(.day)
      Rectangle().fill(.dayTop).frame(height: 17)
      Text(verbatim: weekday)
        .font(.lumkinWeekday)
        .fontWeight(.semibold)
        .foregroundStyle(.onDay)
        .frame(height: 17)
      Text(verbatim: day)
        .font(.lumkinDay)
        .foregroundStyle(.ink)
        .frame(height: 39)
        .offset(y: 17)
    }
    .frame(width: Stamp.size.width, height: Stamp.size.height)
    .clipShape(page)
    .overlay { page.strokeBorder(.line) }
    .overlay {
      if isSent {
        ZStack {
          Circle().fill(.accent).stroke(paper, lineWidth: 2)
          Tick().stroke(
            .onAccent, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
        .frame(width: 18, height: 18)
        .position(x: 44, y: 50)
        .transition(.scale(scale: 1.5).combined(with: .opacity))
      }
    }
    .dynamicTypeSize(.large)
    .accessibilityHidden(true)
  }
}

nonisolated private struct Tick: Shape {
  func path(in rect: CGRect) -> Path {
    Path { path in
      path.move(to: CGPoint(x: 5, y: 9))
      path.addLine(to: CGPoint(x: 8, y: 12))
      path.addLine(to: CGPoint(x: 13, y: 6))
    }
  }
}
