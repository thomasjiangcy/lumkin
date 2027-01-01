import AppKit
import ServiceManagement
import SwiftUI
import Testing

@testable import Lumkin

@Suite struct SettingsTests {
  private final class Login {
    var status = SMAppService.Status.notRegistered
    var allows = true
    var openedSettings = 0

    var item: LoginItem {
      LoginItem(
        LoginItem.Registration(
          status: { self.status },
          register: { self.status = self.allows ? .enabled : .requiresApproval },
          unregister: { self.status = .notRegistered },
          openSettings: { self.openedSettings += 1 }))
    }
  }

  @Test func opensAtLogin() {
    let login = Login()
    let item = login.item

    item.turn(on: true)
    #expect(item.isOn && login.openedSettings == 0)
    item.turn(on: false)
    #expect(!item.isOn && login.openedSettings == 0)
  }

  @Test func opensSystemSettingsWhenTheMacSaysNo() {
    let login = Login()
    login.allows = false
    let item = login.item

    item.turn(on: true)
    #expect(!item.isOn && login.openedSettings == 1)
  }

  @Test func growsAndShrinksTheText() {
    defer { TextSize.reset() }
    let height = {
      NSHostingView(rootView: Text(verbatim: "Lumkin").font(.lumkinBody)).fittingSize.height
    }

    TextSize.reset()
    let usual = height()
    TextSize.grow()
    #expect(height() > usual && !TextSize.isUsual)
    for _ in TextSize.scales { TextSize.grow() }
    #expect(TextSize.scale == 1.75 && !TextSize.canGrow)
    for _ in TextSize.scales { TextSize.shrink() }
    #expect(TextSize.scale == 0.85 && !TextSize.canShrink)
    #expect(height() < usual)
  }

  @Test func hasEverythingInTheMenus() throws {
    let menus = try #require(NSApp.mainMenu).items.compactMap(\.submenu)
    for menu in menus { menu.update() }
    let items = menus.flatMap(\.items)
    let shortcut = { (title: String) in
      items.first { $0.title == title }.map { item in
        (item.keyEquivalentModifierMask.contains(.shift) ? "⇧" : "") + item.keyEquivalent
      }
    }
    #expect(shortcut("Attach files…") == "⇧a")
    #expect(shortcut("Record audio") == "⇧r")
    #expect(shortcut("Stop Lumkin") == ".")
    #expect(shortcut("Close the thread") == "⇧w")
    #expect(shortcut("Bigger text") == "+")
    #expect(shortcut("Smaller text") == "-")
    #expect(shortcut("Usual text size") == "0")
    #expect(shortcut("Settings…") == ",")
  }

  @Test func growsWhatIsOnScreen() async throws {
    TextSize.reset()
    defer { TextSize.reset() }
    let window = try shown(
      VStack {
        SelectableText(words: .plain("Lumkin"), color: .ink)
        GrowsWithEquals()
      })
    try await until("The words are there") { !window.all(SelectingView.self).isEmpty }
    let words = try #require(window.all(SelectingView.self).first)
    let size = {
      (words.textStorage?.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)?.pointSize ?? 0
    }
    let usual = size()
    let equals = try #require(
      NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: "=",
        charactersIgnoringModifiers: "=", isARepeat: false, keyCode: 24))

    #expect(window.performKeyEquivalent(with: equals))
    try await until("The words have grown") { size() > usual }
  }

  @Test func showsSwitchesAsTheyAre() async throws {
    let login = Login()
    login.allows = false
    let window = try shown(
      SettingsView(connected: nil, notices: .refused, login: login.item))
    try await until("Both are there") { window.all(NSSwitch.self).count == 2 }

    for toggle in window.all(NSSwitch.self) {
      #expect(toggle.state == .off)
      toggle.performClick(nil)
    }
    try await Task.sleep(for: .milliseconds(500))
    #expect(window.all(NSSwitch.self).map(\.state) == [.off, .off])
    #expect(login.openedSettings == 1)
  }
}
