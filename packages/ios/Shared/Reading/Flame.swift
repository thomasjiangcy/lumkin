import SwiftUI

nonisolated struct FlamePart {
  let rest: [[CGFloat]]
  let left: [[CGFloat]]
  let right: [[CGFloat]]
}

struct Flame: View {
  let working: Bool

  @Growing(relativeTo: .body) private var size = 26

  var body: some View {
    SwayingFlame(working: working)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

struct Clothes {
  var behind: CGImage?
  var markings: CGImage?
  var front: CGImage?
}

struct Avatar: View {
  let working: Bool
  var size: CGFloat = 56

  @Environment(FileShelf.self) private var shelf
  @State private var clothes = Clothes()

  var body: some View {
    SwayingFlame(working: working, clothes: clothes)
      .frame(width: size * 5 / 7, height: size * 5 / 7)
      .frame(width: size, height: size)
      .background { Circle().fill(.clear).glassEffect(.regular, in: .circle) }
      .accessibilityElement()
      .accessibilityLabel(KeptAppearance.name)
      .accessibilityAddTraits(.isImage)
      .task(id: KeptAppearance.chosen.worn) { await dress() }
  }

  private func dress() async {
    let worn = KeptAppearance.chosen.worn
    async let behind = picture(worn?.behind)
    async let markings = picture(worn?.markings)
    async let front = picture(worn?.front)
    let next = await Clothes(behind: behind, markings: markings, front: front)
    guard !Task.isCancelled else { return }

    withAnimation(.arrive) { clothes = next }
  }

  private func picture(_ hash: String?) async -> CGImage? {
    guard let hash else { return nil }

    return await shelf.loadSmallPicture(of: SentFile(hash: hash, mediaType: "image/png"))
  }
}

struct SwayingFlame: View {
  let working: Bool
  var clothes = Clothes()

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let sways = working && !still

    TimelineView(.upTo60(paused: !sways)) { timeline in
      Drawing(
        sway: timeline.date.timeIntervalSinceReferenceDate / .sway * 2 * .pi,
        strength: sways ? 1 : 0, clothes: clothes)
    }
    .animation(.easeInOut(duration: .sway / 4), value: sways)
  }
}

private struct Drawing: View, Animatable {
  let sway: Double
  var strength: Double
  let clothes: Clothes

  var animatableData: Double {
    get { strength }
    set { strength = newValue }
  }

  var body: some View {
    let colours = KeptAppearance.colours
    let lean = -sin(sway) * strength
    let glow = 1 - 0.14 * (1 - cos(sway)) * strength

    ZStack {
      worn(clothes.behind)
      SwayingShape(part: FlameDrawing.outer, lean: lean).fill(colours.flame)
      SwayingShape(part: FlameDrawing.heart, lean: lean).fill(colours.heart)
        .opacity(glow)
      worn(clothes.markings)
        .mask { SwayingShape(part: FlameDrawing.outer, lean: lean) }
      FlameEyes().fill(colours.eye)
      worn(clothes.front)
    }
    .animation(.arrive, value: KeptAppearance.chosen)
    .rotationEffect(.degrees(5 * lean), anchor: UnitPoint(x: 0.5, y: 0.875))
  }

  @ViewBuilder private func worn(_ picture: CGImage?) -> some View {
    if let picture {
      Image(decorative: picture, scale: 1).resizable()
        .scaleEffect(FlameDrawing.clothes / FlameDrawing.size)
    }
  }
}

nonisolated struct SwayingShape: Shape {
  let part: FlamePart
  var lean: Double

  var animatableData: Double {
    get { lean }
    set { lean = newValue }
  }

  func path(in rect: CGRect) -> Path {
    let toward = lean < 0 ? part.left : part.right
    let curves = zip(part.rest, toward).map { rest, toward in
      let places = zip(rest, toward).map { $0 + ($1 - $0) * abs(lean) }
      return stride(from: 0, to: places.count, by: 2).map {
        CGPoint(x: places[$0], y: places[$0 + 1])
      }
    }

    var path = Path()
    path.move(to: curves[0][0])
    for curve in curves.dropFirst() {
      path.addCurve(to: curve[2], control1: curve[0], control2: curve[1])
    }
    path.closeSubpath()
    return path.applying(.filling(rect))
  }
}

nonisolated private struct FlameEyes: Shape {
  func path(in rect: CGRect) -> Path {
    var path = Path()
    for eye in FlameDrawing.eyes { path.addEllipse(in: eye) }
    return path.applying(.filling(rect))
  }
}

nonisolated extension CGAffineTransform {
  fileprivate static func filling(_ rect: CGRect) -> CGAffineTransform {
    CGAffineTransform(translationX: rect.minX, y: rect.minY)
      .scaledBy(x: rect.width / FlameDrawing.size, y: rect.height / FlameDrawing.size)
  }
}
