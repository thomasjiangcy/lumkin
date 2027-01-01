import SwiftUI

struct SetupPage<Actions: View>: View {
  let title: String
  var words: String?
  var problem: String?
  var showsFlame = true
  @ViewBuilder let actions: Actions

  @Growing(relativeTo: .body) private var widest = 448

  var body: some View {
    ScrollView {
      VStack(spacing: .space24) {
        if showsFlame {
          Image(.flame)
            .resizable()
            .frame(width: 72, height: 72)
            .accessibilityHidden(true)
        }
        VStack(spacing: .space8) {
          Text(title)
            .font(.lumkinTitle)
            .lineHeight(.multiple(factor: .leadingTitle))
            .foregroundStyle(.ink)
            .accessibilityAddTraits(.isHeader)
          if let said = problem ?? words {
            Text(said)
              .font(.lumkinLead)
              .lineHeight(.multiple(factor: .leadingText))
              .foregroundStyle(problem == nil ? .ink2 : .danger)
              .textSelection(.enabled)
          }
        }
        .multilineTextAlignment(.center)
        actions
      }
      .frame(maxWidth: widest)
      .padding(.space32)
      .frame(maxWidth: .infinity)
    }
    .defaultScrollAnchor(.center, for: .alignment)
    .scrollBounceBehavior(.basedOnSize)
    .frame(minWidth: 480, minHeight: 440)
    .background(.bg)
  }
}

struct SetupButton: PrimitiveButtonStyle {
  let kind: LumkinButton.Kind
  let busy: Bool

  func makeBody(configuration: Configuration) -> some View {
    Button(configuration)
      .buttonStyle(.lumkin(kind, busy: busy, inset: .space20))
      .fixedSize()
  }
}

extension PrimitiveButtonStyle where Self == SetupButton {
  static func setup(_ kind: LumkinButton.Kind, busy: Bool = false) -> SetupButton {
    SetupButton(kind: kind, busy: busy)
  }
}
