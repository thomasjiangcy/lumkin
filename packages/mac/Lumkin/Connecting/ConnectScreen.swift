import SwiftUI

extension Connecting.Problem {
  var words: LocalizedStringResource {
    switch self {
    case .notAnAddress: .Words.appConnectNotAnAddress
    case .unreachable: .Words.appConnectUnreachable
    case .older: .Words.appConnectOlder
    case .refused: .Words.appConnectRefused
    case .signedOut: .Words.appConnectEnded
    }
  }
}

struct ConnectScreen: View {
  @Binding var written: String
  let step: Connecting.Step
  let problem: Connecting.Problem?
  let connect: () -> Void
  let showAgain: () -> Void
  let cancel: () -> Void

  @State private var asked: ServerAddress?

  var body: some View {
    switch step {
    case .asked(let address):
      asking(about: address, isWorking: false)
    case .checking(let address) where written.isEmpty:
      asking(about: address, isWorking: true)
    case .writing, .checking:
      writing
    case .approving:
      SetupPage(
        title: String(words: .Words.appConnectInBrowser),
        words: String(words: .Words.appConnectUsePasskey)
      ) {
        HStack(spacing: .space8) {
          Button(.Words.buttonsCancel, action: cancel).buttonStyle(.setup(.quiet))
          Button(.Words.appConnectShowAgain, action: showAgain).buttonStyle(.setup(.plain))
        }
      }
    case .finishing:
      SetupPage(title: String(words: .Words.buttonsConnecting)) {}
    }
  }

  private func asking(about address: ServerAddress, isWorking: Bool) -> some View {
    SetupPage(title: String(words: .Words.appConnectAsk), words: address.name) {
      HStack(spacing: .space8) {
        Button(.Words.buttonsNotNow, action: cancel)
          .buttonStyle(.setup(.quiet))
          .keyboardShortcut(.cancelAction)
        Button(isWorking ? .Words.buttonsConnecting : .Words.buttonsConnect, action: connect)
          .buttonStyle(.setup(.primary, busy: isWorking))
          .keyboardShortcut(.defaultAction)
          .disabled(isWorking)
      }
    }
  }

  private var writing: some View {
    let isWorking = step != .writing

    return SetupPage(
      title: String(words: .Words.appConnectWhere), problem: problem.map { String(words: $0.words) }
    ) {
      VStack(spacing: .space16) {
        AddressField(address: $written)
        Button(isWorking ? .Words.buttonsConnecting : .Words.buttonsConnect, action: connect)
          .buttonStyle(.setup(.primary, busy: isWorking))
          .keyboardShortcut(.defaultAction)
          .disabled(isWorking || written.isBlank)
      }
      .disabled(isWorking)
    }
  }
}

private struct AddressField: View {
  @Binding var address: String

  @FocusState private var isFocused: Bool

  var body: some View {
    TextField(
      text: $address, prompt: Text(verbatim: "lumkin.example.com").foregroundStyle(.ink2)
    ) {
      Text(.Words.appConnectAddress)
    }
    .textFieldStyle(.plain)
    .font(.lumkinLead)
    .foregroundStyle(.ink)
    .autocorrectionDisabled()
    .focused($isFocused)
    .padding(.horizontal, .space16)
    .frame(minHeight: 44)
    .background(.surface, in: .rect(cornerRadius: .cornerControl))
    .overlay {
      RoundedRectangle(cornerRadius: .cornerControl)
        .strokeBorder(isFocused ? .ink2 : .hairline)
    }
    .onAppear { isFocused = true }
  }
}

private struct SetupButton: PrimitiveButtonStyle {
  let kind: LumkinButton.Kind
  let busy: Bool

  func makeBody(configuration: Configuration) -> some View {
    Button(configuration)
      .buttonStyle(.lumkin(kind, busy: busy, inset: .space20))
      .fixedSize()
  }
}

extension PrimitiveButtonStyle where Self == SetupButton {
  fileprivate static func setup(_ kind: LumkinButton.Kind, busy: Bool = false) -> SetupButton {
    SetupButton(kind: kind, busy: busy)
  }
}
