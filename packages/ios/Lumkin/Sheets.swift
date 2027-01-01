import SwiftUI

struct CloseButton: View {
  let close: () -> Void

  var body: some View {
    Button(.Words.buttonsClose, systemImage: "xmark", role: .close) { close() }
      .labelStyle(.iconOnly)
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
  }
}

extension KeyboardShortcut? { static var card: KeyboardShortcut? { .defaultAction } }

struct FitsCard: ViewModifier {
  let height: CGFloat

  func body(content: Content) -> some View {
    content
      .modifier(FillsWidth())
      .modifier(Fitted(height: height))
      .presentationDragIndicator(.visible)
      .presentationBackground(.surface)
      .tint(.ink)
  }
}

struct Fitted: ViewModifier, Animatable {
  var height: CGFloat

  var animatableData: CGFloat {
    get { height }
    set { height = newValue }
  }

  func body(content: Content) -> some View {
    content
      .frame(maxWidth: .infinity, idealHeight: height, maxHeight: .infinity)
      .presentationSizing(.form.fitted(horizontal: false, vertical: true))
      .presentationDetents([.height(height)])
  }
}

struct FillsWidth: ViewModifier {
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var isBesideClock: Bool?

  func body(content: Content) -> some View {
    content
      .ignoresSafeArea(.container, edges: isBesideClock == false ? .horizontal : [])
      .background {
        Rectangle()
          .fill(.surface)
          .onGeometryChange(for: Bool.self, of: Self.reachesClock) { reaches in
            withAnimation(still || isBesideClock == nil ? nil : .change) { isBesideClock = reaches }
          }
          .ignoresSafeArea()
      }
  }

  private nonisolated static func reachesClock(_ card: GeometryProxy) -> Bool {
    guard #available(iOS 27.1, *) else { return true }

    return !card.reservedRegions(kind: .occlusion).isEmpty
  }
}
