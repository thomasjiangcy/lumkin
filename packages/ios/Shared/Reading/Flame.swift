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
  @Late var typed = ""

  @Environment(FileShelf.self) private var shelf
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var clothes = Clothes()
  @State private var watchesUntil = Date.distantPast

  var body: some View {
    TimelineView(.upTo(working ? 60 : 30, paused: still)) { timeline in
      let isWatching = timeline.date < watchesUntil

      LiveFlame(
        time: timeline.date.timeIntervalSinceReferenceDate, working: working ? 1 : 0,
        watching: isWatching ? 1 : 0, still: still, clothes: clothes
      )
      .animation(.easeInOut(duration: .change), value: isWatching)
    }
    .animation(.easeInOut(duration: .sway / 4), value: working)
    .frame(width: size * 5 / 7, height: size * 5 / 7)
    .frame(width: size, height: size)
    .background { Circle().fill(.clear).glassEffect(.regular, in: .circle) }
    .accessibilityElement()
    .accessibilityLabel(KeptAppearance.name)
    .accessibilityAddTraits(.isImage)
    .task(id: KeptAppearance.chosen.worn) { await dress() }
    .onChange(of: typed) { _, typed in
      watchesUntil = typed.isEmpty ? .distantPast : .now + FlameAtRest.watches
    }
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

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let sways = working && !still

    TimelineView(.upTo(60, paused: !sways)) { timeline in
      SwayingDrawing(
        time: timeline.date.timeIntervalSinceReferenceDate, strength: sways ? 1 : 0)
    }
    .animation(.easeInOut(duration: .sway / 4), value: sways)
  }
}

private struct SwayingDrawing: View, Animatable {
  let time: TimeInterval
  var strength: Double

  var animatableData: Double {
    get { strength }
    set { strength = newValue }
  }

  var body: some View { Drawing(pose: .resting.mixed(with: .working(at: time), by: strength)) }
}

private struct LiveFlame: View, Animatable {
  let time: TimeInterval
  var working: Double
  var watching: Double
  let still: Bool
  let clothes: Clothes

  var animatableData: AnimatablePair<Double, Double> {
    get { AnimatablePair(working, watching) }
    set { (working, watching) = (newValue.first, newValue.second) }
  }

  var body: some View {
    Drawing(
      pose: still
        ? .resting
        : .idle(at: time).mixed(with: .watching(at: time), by: watching)
          .mixed(with: .thinking(at: time), by: working),
      clothes: clothes)
  }
}

private struct Drawing: View {
  let pose: FlamePose
  var clothes = Clothes()

  var body: some View {
    let colours = KeptAppearance.colours
    let foot = UnitPoint(x: 0.5, y: 0.875)

    ZStack {
      worn(clothes.behind)
      SwayingShape(part: FlameDrawing.outer, lean: pose.lean).fill(colours.flame)
      SwayingShape(part: FlameDrawing.heart, lean: pose.lean).fill(colours.heart)
        .opacity(pose.glow)
      worn(clothes.markings)
        .mask { SwayingShape(part: FlameDrawing.outer, lean: pose.lean) }
      FlameEyes(gaze: pose.gaze, open: pose.open).fill(colours.eye)
      worn(clothes.front)
    }
    .animation(.arrive, value: KeptAppearance.chosen)
    .scaleEffect(x: 1 - 0.6 * pose.breath, y: 1 + pose.breath, anchor: foot)
    .rotationEffect(.degrees(5 * pose.lean), anchor: foot)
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
  let gaze: CGPoint
  let open: Double

  func path(in rect: CGRect) -> Path {
    var path = Path()
    for eye in FlameDrawing.eyes {
      path.addEllipse(
        in: eye.insetBy(dx: 0, dy: eye.height * (1 - open) / 2).offsetBy(dx: gaze.x, dy: gaze.y))
    }
    return path.applying(.filling(rect))
  }
}

nonisolated extension CGAffineTransform {
  fileprivate static func filling(_ rect: CGRect) -> CGAffineTransform {
    CGAffineTransform(translationX: rect.minX, y: rect.minY)
      .scaledBy(x: rect.width / FlameDrawing.size, y: rect.height / FlameDrawing.size)
  }
}
