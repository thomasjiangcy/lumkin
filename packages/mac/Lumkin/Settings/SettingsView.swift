import SwiftUI

struct SettingsView: View {
  let connected: OpenLumkin?
  let notices: Notices
  @State private var login: LoginItem

  @Environment(\.appearsActive) private var isInFront

  init(connected: OpenLumkin?, notices: Notices, login: LoginItem = LoginItem()) {
    self.connected = connected
    self.notices = notices
    _login = State(initialValue: login)
  }

  var body: some View {
    SettingsPage(
      opensAtLogin: Binding {
        login.isOn
      } set: {
        login.turn(on: $0)
      },
      notifies: Binding {
        notices.isOn
      } set: { isOn in
        Task { await notices.turn(on: isOn) }
      },
      lumkin: connected?.server.address.name, isSigningOut: connected?.isSigningOut ?? false,
      signOut: { connected?.signOut() }
    )
    .alert(
      .Words.accountNotSignedOut,
      isPresented: Binding {
        connected?.signOutFailed ?? false
      } set: {
        connected?.signOutFailed = $0
      }
    ) {
      Button(.Words.accountSignOutHere, role: .destructive) { connected?.forget() }
      Button(.Words.buttonsCancel, role: .cancel) {}
    }
    .windowDismissBehavior(connected?.isSigningOut == true ? .disabled : .automatic)
    .onChange(of: isInFront, initial: true) {
      login.check()
      Task { await notices.check() }
    }
  }
}

struct SettingsPage: View {
  @Binding var opensAtLogin: Bool
  @Binding var notifies: Bool
  let lumkin: String?
  var isSigningOut = false
  var signOut: () -> Void = {}

  @Growing private var width = 420
  @Growing private var row = 44

  var body: some View {
    VStack(spacing: 0) {
      SettingsSwitch(name: .Words.settingsOpenAtLogin, isOn: $opensAtLogin, height: row)
      Divider().overlay(.line)
      SettingsSwitch(name: .Words.settingsNotifications, isOn: $notifies, height: row)
      if let lumkin {
        Divider().overlay(.line)
        HStack(spacing: .space12) {
          VStack(alignment: .leading, spacing: .space4) {
            Text(.Words.settingsSignedInTo)
            Text(lumkin).font(.lumkinSmall).foregroundStyle(.ink2).lineLimit(1)
              .truncationMode(.middle).textSelection(.enabled)
          }
          .accessibilityElement(children: .combine)
          Spacer(minLength: .space12)
          Button(
            isSigningOut ? .Words.accountSigningOut : .Words.buttonsSignOut, role: .destructive,
            action: signOut
          )
          .buttonStyle(.quietPress)
          .foregroundStyle(.danger)
          .fontWeight(.medium)
          .disabled(isSigningOut)
        }
        .padding(.vertical, .space12)
      }
    }
    .font(.lumkinBody)
    .foregroundStyle(.ink)
    .padding(.horizontal, .space16)
    .background(.surface, in: .rect(cornerRadius: .cornerCard))
    .padding(.space16)
    .frame(width: width)
    .background(.bg)
  }
}

private struct SettingsSwitch: View {
  let name: LocalizedStringResource
  @Binding var isOn: Bool
  let height: CGFloat

  var body: some View {
    HStack {
      Text(name).accessibilityHidden(true)
      Spacer()
      Toggle(name, isOn: $isOn).labelsHidden().toggleStyle(.switch).tint(.accent)
    }
    .frame(minHeight: height)
  }
}
