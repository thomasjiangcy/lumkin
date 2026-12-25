import Foundation
import Testing

@testable import Lumkin

struct LanguageTests {
  private let singapore = Locale(identifier: "en_SG")

  @Test func speaksTheChosenLanguageOnAPhoneSetToAnother() {
    var hello = LocalizedStringResource.Words.helloMorning
    hello.locale = Language.locale(speaking: "zh-Hans", in: singapore)

    #expect(String(localized: hello) == "早上好。")
  }

  @Test func writesDatesAsThePhonesRegionDoes() {
    let locale = Language.locale(speaking: "zh-Hans", in: singapore)

    #expect(locale.language.languageCode == .chinese)
    #expect(locale.region == .singapore)
    #expect(locale.hourCycle == singapore.hourCycle)
  }

  @Test func hasEveryPermissionInChinese() throws {
    let path = try #require(Bundle.main.path(forResource: "zh-Hans", ofType: "lproj"))
    let chinese = try #require(Bundle(path: path))

    for permission in [
      "NSCameraUsageDescription", "NSMicrophoneUsageDescription",
      "NSPhotoLibraryAddUsageDescription",
    ] {
      let asked = chinese.localizedString(forKey: permission, value: nil, table: "InfoPlist")
      #expect(asked.contains("用于"))
    }
  }
}
