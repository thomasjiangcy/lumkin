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
}
