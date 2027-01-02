import CoreGraphics
import Foundation

nonisolated struct FlamePose: Equatable {
  var lean = 0.0
  var breath = 0.0
  var glow = 1.0
  var open = 1.0
  var gaze = CGPoint.zero

  static let resting = FlamePose()

  static func idle(at time: TimeInterval) -> FlamePose {
    let moment = time.truncatingRemainder(dividingBy: FlameAtRest.repeats)
    let breath = wave(time, FlameAtRest.breath.seconds)

    return FlamePose(
      lean: FlameAtRest.sways.reduce(0) { $0 + $1.lean * wave(time, $1.seconds) },
      breath: FlameAtRest.breath.height * breath, glow: 1 - 0.05 * (1 + breath),
      open: open(at: moment),
      gaze: FlameAtRest.glances.reduce(.zero) { gaze, glance in
        let turned =
          eased((moment - glance.at) / FlameAtRest.turn)
          * (1 - eased((moment - glance.at - glance.lasts) / FlameAtRest.turn))

        return CGPoint(x: gaze.x + glance.x * turned, y: gaze.y + glance.y * turned)
      })
  }

  static func watching(at time: TimeInterval) -> FlamePose {
    var pose = idle(at: time)
    pose.gaze = looking(FlameAtRest.watching, at: time)
    return pose
  }

  static func working(at time: TimeInterval) -> FlamePose {
    FlamePose(
      lean: -wave(time, .sway), glow: 1 - 0.14 * (1 - cos(time / .sway * 2 * .pi)))
  }

  static func thinking(at time: TimeInterval) -> FlamePose {
    var pose = working(at: time)
    pose.open = idle(at: time).open
    pose.gaze = looking(FlameAtRest.thinking, at: time)
    return pose
  }

  func mixed(with other: FlamePose, by amount: Double) -> FlamePose {
    func mix(_ from: Double, _ to: Double) -> Double { from + (to - from) * amount }

    return FlamePose(
      lean: mix(lean, other.lean), breath: mix(breath, other.breath), glow: mix(glow, other.glow),
      open: mix(open, other.open),
      gaze: CGPoint(x: mix(gaze.x, other.gaze.x), y: mix(gaze.y, other.gaze.y)))
  }

  private static func open(at moment: Double) -> Double {
    let blinking = FlameAtRest.blinks.first { ($0...$0 + FlameAtRest.blink).contains(moment) }

    return blinking.map { 1 - 0.9 * sin((moment - $0) / FlameAtRest.blink * .pi) } ?? 1
  }

  private static func looking(_ look: (x: Double, y: Double, seconds: Double), at time: Double)
    -> CGPoint
  {
    CGPoint(x: look.x * wave(time, look.seconds), y: look.y)
  }

  private static func wave(_ time: Double, _ seconds: Double) -> Double {
    sin(time / seconds * 2 * .pi)
  }

  private static func eased(_ amount: Double) -> Double {
    let within = min(1, max(0, amount))

    return within * within * (3 - 2 * within)
  }
}
