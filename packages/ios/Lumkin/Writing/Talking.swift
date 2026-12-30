import Observation
import SwiftUI

@Observable final class Talking {
  enum Phase {
    case waiting, pressed, holding, letGo, handsFree, cancelled
  }

  static let toCancel: CGFloat = 100
  static let toHandsFree: CGFloat = 70

  private(set) var phase = Phase.waiting
  private(set) var left: CGFloat = 0
  private(set) var up: CGFloat = 0
  var bubbleHeight: CGFloat = 0

  init(_ phase: Phase = .waiting, left: CGFloat = 0, up: CGFloat = 0) {
    self.phase = phase
    self.left = left
    self.up = up
  }

  var isDown: Bool { phase == .pressed || phase == .holding }

  var cancelling: Double { left / Self.toCancel }

  var isNearlyCancelled: Bool { cancelling > 0.8 }

  var freeing: Double { up / Self.toHandsFree }

  func press() {
    phase = .pressed
    (left, up) = (0, 0)

    Task {
      try? await Task.sleep(for: .seconds(.change))
      hold()
    }
  }

  func hold() {
    if phase == .pressed { phase = .holding }
  }

  func slide(by moved: CGSize) {
    if max(abs(moved.width), abs(moved.height)) > 10 { hold() }
    guard phase == .holding else { return }

    let (left, up) = (max(-moved.width, 0), max(-moved.height, 0))
    self.left = left >= up ? min(left, Self.toCancel) : 0
    self.up = up > left ? min(up, Self.toHandsFree) : 0

    if self.left == Self.toCancel { phase = .cancelled }
    if self.up == Self.toHandsFree { phase = .handsFree }
  }

  func goHandsFree() { phase = .handsFree }

  func letGo(sends: Bool) {
    guard isDown else { return }

    phase = phase == .holding && sends ? .letGo : .handsFree
  }

  func shows(_ recorder: Recorder?) -> Bool {
    switch (phase, recorder?.state) {
    case (.holding, .recording), (.letGo, .recording), (.letGo, .sending): true
    default: false
    }
  }
}
