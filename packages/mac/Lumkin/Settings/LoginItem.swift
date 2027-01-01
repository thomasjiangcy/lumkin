import Observation
import ServiceManagement

@Observable final class LoginItem {
  struct Registration {
    var status: () -> SMAppService.Status
    var register: () throws -> Void
    var unregister: () throws -> Void
    var openSettings: () -> Void

    static let this = Registration(
      status: { SMAppService.mainApp.status }, register: { try SMAppService.mainApp.register() },
      unregister: { try SMAppService.mainApp.unregister() },
      openSettings: { SMAppService.openSystemSettingsLoginItems() })
  }

  private(set) var isOn = false

  @ObservationIgnored private let registration: Registration

  init(_ registration: Registration = .this) { self.registration = registration }

  func check() { isOn = registration.status() == .enabled }

  func turn(on: Bool) {
    if on {
      try? registration.register()
    } else {
      try? registration.unregister()
    }
    check()
    if isOn != on { registration.openSettings() }
  }
}
