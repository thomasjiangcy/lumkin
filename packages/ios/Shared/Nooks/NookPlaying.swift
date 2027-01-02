import SwiftUI

nonisolated struct NookPlay {
  let seconds: TimeInterval
  let layers: [NookLayer]
}

nonisolated struct NookLayer {
  enum Drawing {
    case thing(ImageResource)
    case lumkin(NookLumkin)
  }

  let drawing: Drawing
  let moves: NookMoves
}

nonisolated struct NookLumkin {
  let at: CGPoint
  let size: CGFloat
  let lean: Double
  let look: CGPoint
  let eyes: ImageResource
  let wearing: ImageResource?
  let eyeMoves: NookMoves
}

nonisolated struct NookMoves {
  var about = CGPoint.zero
  var move: [[CGFloat]] = []
  var turn: [[CGFloat]] = []
  var scale: [[CGFloat]] = []
  var shown: [[CGFloat]] = []

  static func value(of track: [[CGFloat]], at moment: Double) -> [CGFloat]? {
    guard let next = track.firstIndex(where: { $0[0] > moment }), next > 0 else {
      return track.last.map { Array($0.dropFirst()) }
    }
    let (from, to) = (track[next - 1], track[next])
    let through = UnitCurve.easeInOut.value(at: (moment - from[0]) / (to[0] - from[0]))

    return zip(from, to).dropFirst().map { $0 + ($1 - $0) * through }
  }
}

extension Nook {
  static func play(of scene: String?) -> NookPlay {
    switch scene {
    case "reading": .reading
    case "watering": .watering
    case "keys": .keys
    case "music": .music
    case "photos": .photos
    case "stars": .stars
    default: .resting
    }
  }
}

struct NookPlaying: View {
  let play: NookPlay

  @Environment(\.accessibilityReduceMotion) private var still
  @State private var start = Date.now.addingTimeInterval(.wait)

  var body: some View {
    TimelineView(.upTo(60, paused: still)) { timeline in
      let elapsed = still ? 0 : max(0, timeline.date.timeIntervalSince(start))

      NookMoment(
        play: play, moment: (elapsed / play.seconds).truncatingRemainder(dividingBy: 1),
        sway: elapsed / .sway * 2 * .pi)
    }
  }
}

struct NookMoment: View {
  let play: NookPlay
  let moment: Double
  let sway: Double

  var body: some View {
    GeometryReader { room in
      let unit = room.size.width / 96

      ForEach(play.layers.indices, id: \.self) { index in
        let layer = play.layers[index]

        ZStack(alignment: .topLeading) {
          switch layer.drawing {
          case .thing(let thing):
            Image(thing).resizable()
          case .lumkin(let lumkin):
            standing(lumkin, unit: unit)
          }
        }
        .frame(width: 96 * unit, height: 96 * unit, alignment: .topLeading)
        .moving(layer.moves, at: moment, unit: unit, size: 96)
      }
    }
    .aspectRatio(1, contentMode: .fit)
  }

  private func standing(_ lumkin: NookLumkin, unit: CGFloat) -> some View {
    let grid = FlameDrawing.size
    let scaled = unit * lumkin.size

    return ZStack {
      SwayingShape(part: FlameDrawing.outer, lean: -sin(sway)).fill(KeptAppearance.colours.flame)
      SwayingShape(part: FlameDrawing.heart, lean: -sin(sway)).fill(KeptAppearance.colours.heart)
        .opacity(0.86 + 0.14 * cos(sway))
      Image(lumkin.eyes).resizable()
        .offset(x: lumkin.look.x * scaled, y: lumkin.look.y * scaled)
        .moving(lumkin.eyeMoves, at: moment, unit: scaled, size: grid)
      if let wearing = lumkin.wearing {
        Image(wearing).resizable()
      }
    }
    .frame(width: grid * scaled, height: grid * scaled)
    .rotationEffect(.degrees(lumkin.lean), anchor: UnitPoint(x: 0.5, y: 22.5 / grid))
    .offset(
      x: (lumkin.at.x - 12 * lumkin.size) * unit, y: (lumkin.at.y - 22.5 * lumkin.size) * unit)
  }
}

extension View {
  fileprivate func moving(
    _ moves: NookMoves, at moment: Double, unit: CGFloat, size: CGFloat
  ) -> some View {
    let anchor = UnitPoint(x: moves.about.x / size, y: moves.about.y / size)
    let move = NookMoves.value(of: moves.move, at: moment) ?? [0, 0]
    let turn = NookMoves.value(of: moves.turn, at: moment) ?? [0]
    let scale = NookMoves.value(of: moves.scale, at: moment) ?? [1, 1]
    let shown = NookMoves.value(of: moves.shown, at: moment) ?? [1]

    return scaleEffect(x: scale[0], y: scale[1], anchor: anchor)
      .rotationEffect(.degrees(turn[0]), anchor: anchor)
      .offset(x: move[0] * unit, y: move[1] * unit)
      .opacity(shown[0])
  }
}
