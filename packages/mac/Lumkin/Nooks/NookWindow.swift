import SwiftUI

struct NookWindow: View {
  static let id = "nook"

  let connected: OpenLumkin?
  let nook: String?

  @Environment(\.dismiss) private var dismiss

  var body: some View {
    if let connected, let nook, let page = connected.nookPages[nook] {
      let known = connected.lumkin.nooks.first { $0.id == nook }

      NookScreen(name: known?.name, scene: known?.scene, page: page)
        .id(ObjectIdentifier(page))
        .onDisappear { connected.close(page) }
    } else {
      Color.bg.ignoresSafeArea().onAppear { dismiss() }
    }
  }
}

struct NookScreen: View {
  let name: String?
  let scene: String?
  let page: NookPage

  @Environment(\.dismiss) private var dismiss
  @Environment(\.openWindow) private var openWindow

  var body: some View {
    NookView(page: page, scene: scene)
      .frame(minWidth: 360, minHeight: 400)
      .navigationTitle(name ?? String(words: .Words.nooksTitle))
      .toolbar {
        if page.isInside {
          ToolbarItem(placement: .navigation) {
            Button(.Words.nookPageBack, systemImage: "chevron.backward", action: page.back)
              .help(Text(.Words.nookPageBack))
          }
        }
      }
      .onChange(of: page.hasLeft) {
        openWindow(id: "main")
        dismiss()
      }
  }
}
