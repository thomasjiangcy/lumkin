import Testing
import UIKit

@testable import Lumkin

@Test(arguments: ["InstrumentSerif-Regular", "InstrumentSans-Regular"])
func loadsItsFonts(name: String) {
  #expect(UIFont(name: name, size: 16) != nil)
}
