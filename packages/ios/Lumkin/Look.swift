import CoreText
import SwiftUI

nonisolated extension Color {
  init(day: UInt32, night: UInt32) {
    self.init(
      uiColor: UIColor { UIColor(rgba: $0.userInterfaceStyle == .dark ? night : day) })
  }
}

nonisolated extension UIColor {
  fileprivate convenience init(rgba: UInt32) {
    let part = { (shift: UInt32) in CGFloat(rgba >> shift & 0xff) / 255 }

    self.init(red: part(24), green: part(16), blue: part(8), alpha: part(0))
  }
}

extension ShapeStyle where Self == AnyShapeStyle {
  static var paper: AnyShapeStyle { raised(.surface) }

  static func raised(_ paper: Color) -> AnyShapeStyle {
    AnyShapeStyle(
      paper
        .shadow(.inner(color: .edgeLight, radius: 0, y: 1))
        .shadow(.drop(color: .edgeDark, radius: 0, y: 1))
        .shadow(.drop(color: .lift, radius: 2.5, y: 2)))
  }
}

func loadFonts() {
  let fonts = Bundle.main.urls(forResourcesWithExtension: "woff2", subdirectory: nil) ?? []

  for font in fonts { CTFontManagerRegisterFontsForURL(font as CFURL, .process, nil) }
}

struct LumkinButton: ButtonStyle {
  enum Kind {
    case primary, plain, quiet
    case draining(CGFloat)
  }

  let kind: Kind
  let busy: Bool
  let inset: CGFloat

  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.lumkinLabel)
      .fontWeight(.medium)
      .foregroundStyle(words)
      .padding(.horizontal, inset)
      .padding(.vertical, .space12)
      .frame(maxWidth: .infinity, minHeight: 44)
      .background { paper }
      .contentShape(.rect)
      .opacity(isEnabled || busy ? 1 : 0.4)
      .offset(y: configuration.isPressed ? 1 : 0)
      .animation(.press, value: configuration.isPressed)
  }

  private var words: Color {
    switch kind {
    case .primary: .onAccent
    case .plain, .draining: .ink
    case .quiet: .ink2
    }
  }

  @ViewBuilder private var paper: some View {
    let shape = RoundedRectangle(cornerRadius: .cornerControl)

    switch kind {
    case .primary:
      shape.fill(
        .accent
          .shadow(.inner(color: .accentEdgeLight, radius: 0, y: 1))
          .shadow(.drop(color: .accentEdgeDark, radius: 0, y: 1))
          .shadow(.drop(color: .lift, radius: 2, y: 2)))
    case .plain:
      shape.fill(.paper).strokeBorder(.hairline)
    case .draining(let left):
      shape.fill(.paper)
        .overlay {
          Rectangle().fill(KeptAppearance.colours.tint).scaleEffect(x: left, anchor: .leading)
            .clipShape(shape)
        }
        .overlay { shape.strokeBorder(.hairline) }
    case .quiet:
      EmptyView()
    }
  }
}

extension ButtonStyle where Self == LumkinButton {
  static func lumkin(
    _ kind: LumkinButton.Kind, busy: Bool = false, inset: CGFloat = .space16
  ) -> LumkinButton {
    LumkinButton(kind: kind, busy: busy, inset: inset)
  }
}

struct TitledPage<Actions: View>: View {
  let title: String
  let words: String
  let problem: String?
  var showsFlame = true
  @ViewBuilder let actions: Actions

  @ScaledMetric(relativeTo: .body) private var widest = 448

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: .space24) {
        VStack(alignment: .leading, spacing: .space8) {
          if showsFlame {
            Image(.flame)
              .resizable()
              .frame(width: 56, height: 56)
              .offset(x: -12)
              .accessibilityHidden(true)
          }
          Text(title)
            .font(.lumkinTitle)
            .lineHeight(.multiple(factor: .leadingTitle))
            .foregroundStyle(.ink)
            .accessibilityAddTraits(.isHeader)
          Text(problem ?? words)
            .font(.lumkinLead)
            .lineHeight(.multiple(factor: .leadingText))
            .foregroundStyle(problem == nil ? .ink2 : .danger)
        }
        VStack(spacing: .space8) { actions }
      }
      .frame(maxWidth: widest, alignment: .leading)
      .frame(maxWidth: .infinity)
      .padding(.horizontal, .space20)
      .padding(.top, .space64)
    }
  }
}
