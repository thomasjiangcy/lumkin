import SwiftUI

struct LiveWindow: View {
  static let id = "live"

  let connected: OpenLumkin?
  let address: URL?

  @Environment(\.dismiss) private var dismiss

  var body: some View {
    if let connected, let address {
      ZStack {
        Color.bg.ignoresSafeArea()
        if let page = connected.livePages[address] {
          LiveView(page: page)
            .onChange(of: page.isLeft) { dismiss() }
            .onDisappear { connected.close(page) }
        }
      }
      .frame(minWidth: 360, minHeight: 400)
      .navigationTitle(Text(.Words.servicesBrowser))
      .onAppear { connected.open(live: address) }
      .id(ObjectIdentifier(connected))
    } else {
      Color.bg.ignoresSafeArea().onAppear { dismiss() }
    }
  }
}
