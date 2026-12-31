import SwiftUI
import Testing

@testable import Lumkin

@Suite(.serialized) struct AppearanceTests {
  private let green = Data(
    ##"""
    {"name": "Ember", "colours": {
      "flame": {"light": "#3f8f5b", "dark": "#5bae78"},
      "heart": {"light": "#c9e2b3", "dark": "#dcf0cb"},
      "eye": {"light": "#1f2f24", "dark": "#18241c"},
      "tint": {"light": "#d5e6da", "dark": "#43564a"}
    }, "worn": {"behind": null, "markings": null, "front": "a1b2"}}
    """##.utf8)

  @Test func takesTheNameAndColoursTheServerGives() throws {
    defer { KeptAppearance.follow(nil) }

    KeptAppearance.follow(try JSONDecoder().decode(Appearance.self, from: green))

    #expect(KeptAppearance.name == "Ember")
    #expect(KeptAppearance.chosen.worn == Appearance.Worn(front: "a1b2"))
    #expect(flame(in: .light) == "#3F8F5B")
    #expect(flame(in: .dark) == "#5BAE78")
    #expect(UserDefaults.standard.data(forKey: "appearance") != nil)
  }

  @Test func comesAsLumkinInCoral() {
    KeptAppearance.follow(nil)

    #expect(KeptAppearance.name == "Lumkin")
    #expect(flame(in: .light) == "#D9714D")
  }

  @Test func staysCoralWhenAColourCannotBeRead() throws {
    let odd = String(decoding: green, as: UTF8.self).replacing("#3f8f5b", with: "green")
    defer { KeptAppearance.follow(nil) }

    KeptAppearance.follow(try JSONDecoder().decode(Appearance.self, from: Data(odd.utf8)))

    #expect(KeptAppearance.name == "Ember")
    #expect(flame(in: .light) == "#D9714D")
  }

  private func flame(in style: ColorScheme) -> String {
    var environment = EnvironmentValues()
    environment.colorScheme = style
    let color = KeptAppearance.colours.flame.resolve(in: environment)
    let parts = [color.red, color.green, color.blue]

    return "#" + parts.map { String(format: "%02X", Int(($0 * 255).rounded())) }.joined()
  }
}
