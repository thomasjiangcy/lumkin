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
    PhaseAnimator(
      working && !still ? Sway.allCases : [.rest], content: { Drawing(sway: $0, clothes: clothes) }
    ) { _ in
      .easeInOut(duration: .sway / 4)
    }
  }
}

nonisolated private enum Sway: CaseIterable {
  case rest, left, dim, right

  var lean: Double {
    switch self {
    case .rest, .dim: 0
    case .left: -1
    case .right: 1
    }
  }

  var glow: Double {
    switch self {
    case .rest: 1
    case .left, .right: 0.86
    case .dim: 0.72
    }
  }
}

private struct Drawing: View {
  let sway: Sway
  let clothes: Clothes

  var body: some View {
    let colours = KeptAppearance.colours

    ZStack {
      worn(clothes.behind)
      SwayingShape(part: FlameDrawing.outer, lean: sway.lean).fill(colours.flame)
      SwayingShape(part: FlameDrawing.heart, lean: sway.lean).fill(colours.heart)
        .opacity(sway.glow)
      worn(clothes.markings)
        .mask { SwayingShape(part: FlameDrawing.outer, lean: sway.lean) }
      FlameEyes().fill(colours.eye)
      worn(clothes.front)
    }
    .animation(.arrive, value: KeptAppearance.chosen)
    .rotationEffect(.degrees(5 * sway.lean), anchor: UnitPoint(x: 0.5, y: 0.875))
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
