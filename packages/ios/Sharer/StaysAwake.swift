import Foundation

final class StaysAwake {
  private let ended = DispatchSemaphore(value: 0)

  init() {
    let ended = ended
    ProcessInfo.processInfo.performExpiringActivity(withReason: "Sending to Lumkin") { expires in
      if expires { ended.signal() } else { ended.wait() }
    }
  }

  func end() { ended.signal() }
}
