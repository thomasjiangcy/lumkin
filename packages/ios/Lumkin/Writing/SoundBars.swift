import SwiftUI

struct SoundBars: View {
  let recorder: Recorder
  var color = Color.warm
  var widest: CGFloat?

  private let width: CGFloat = 3
  private let step: CGFloat = 6
  private let every: TimeInterval = 0.1
  private let growing: TimeInterval = 0.35
  private let fading: CGFloat = 12

  private var speed: CGFloat { step / every }

  var body: some View {
    TimelineView(.animation(paused: recorder.state != .recording)) { timeline in
      let end = recorder.heard(at: timeline.date)

      Canvas { canvas, size in
        draw(to: end, in: size, on: canvas)
      }
      .frame(width: widest.map { min($0, max(CGFloat(end) * speed, 0)) })
    }
  }

  private func draw(to end: TimeInterval, in size: CGSize, on canvas: GraphicsContext) {
    let past = widest == nil ? fading : min(max(CGFloat(end) * speed - size.width, 0), fading)
    let newest = Int(end / every)
    let shown = Int(size.width / step) + 1

    for place in stride(from: newest, through: newest - shown, by: -1) {
      let at = Double(place) * every
      let age = end - at
      let right = size.width - CGFloat(age) * speed
      guard right > 0, place >= 0 || widest == nil else { break }

      let grown = place < 0 ? 1 : eased(age / growing)
      let height = width + (size.height - width) * (place < 0 ? 0 : level(at) * grown)
      let bar = CGRect(
        x: right - width, y: (size.height - height) / 2, width: width, height: height)
      var bars = canvas
      bars.opacity =
        min(age * 10, 1) * (place < 0 ? 1 : max(1 - past / fading, min(right / fading, 1)))
      bars.fill(
        Path(roundedRect: bar, cornerRadius: width / 2), with: .color(place < 0 ? .line : color))
    }
  }

  private func eased(_ part: Double) -> Double {
    let part = min(max(part, 0), 1)
    return part * part * (3 - 2 * part)
  }

  private func level(_ at: TimeInterval) -> Double {
    let place = at / Recorder.beat
    let near = Int(place.rounded(.down)) - 3...Int(place.rounded(.down)) + 4
    var (sum, all) = (0.0, 0.0)
    for each in near {
      let away = (Double(each) - place) / 2
      let weight = exp(-away * away)
      sum += weight * (recorder.levels.indices.contains(each) ? recorder.levels[each] : 0)
      all += weight
    }
    return sum / all
  }
}
