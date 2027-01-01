import SwiftUI

private struct Sample: View {
  var lumkin: String? = "lumkin.example.com"
  var isSigningOut = false

  @State private var opensAtLogin = true
  @State private var notifies = false

  var body: some View {
    SettingsPage(
      opensAtLogin: $opensAtLogin, notifies: $notifies, lumkin: lumkin,
      isSigningOut: isSigningOut)
  }
}

let settings = [
  Case("Settings/connected", Sample()),
  Case("Settings/not-connected", Sample(lumkin: nil)),
  Case("Settings/signing-out", Sample(isSigningOut: true)),
  Case(
    "Settings/long-address",
    Sample(lumkin: "a-very-long-name-for-a-family-server.lumkin.example.com:8443")),
]
