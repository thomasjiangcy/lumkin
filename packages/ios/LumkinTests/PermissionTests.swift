import Foundation
import Testing

@testable import Lumkin

@Suite struct PermissionTests {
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
