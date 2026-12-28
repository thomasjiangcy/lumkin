import SwiftUI

struct Offer {
  var turnOn: () -> Void = {}
  var putOff: () -> Void = {}
}

struct NotificationsOffer: View {
  let offer: Offer

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 0) {
        words
        Spacer(minLength: .space16)
        buttons
      }
      VStack(alignment: .leading, spacing: 0) {
        words
        buttons.frame(maxWidth: .infinity, alignment: .trailing)
      }
      .padding(.top, .space12)
    }
    .padding(.horizontal, .space16)
    .background {
      RoundedRectangle(cornerRadius: .cornerCard).fill(.paper).strokeBorder(.hairline)
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility3)
  }

  private var words: some View {
    Text(.Words.notificationsOffer)
      .font(.lumkinLabel)
      .fontWeight(.medium)
      .foregroundStyle(.ink)
  }

  private var buttons: some View {
    HStack(spacing: .space16) {
      button(.Words.buttonsNotNow, offer.putOff).foregroundStyle(.ink2)
      button(.Words.buttonsTurnOn, offer.turnOn).fontWeight(.semibold).foregroundStyle(.accent)
    }
    .font(.lumkinLabel)
  }

  private func button(
    _ words: LocalizedStringResource, _ press: @escaping () -> Void
  ) -> some View {
    Button(action: press) {
      Text(words).fixedSize().frame(minHeight: 44).contentShape(.rect)
    }
    .buttonStyle(.quietPress)
  }
}
