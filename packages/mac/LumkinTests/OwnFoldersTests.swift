import Foundation
import Testing

@testable import Lumkin

struct OwnFoldersTests {
  @Test func keepsToFoldersOfItsOwn() throws {
    let name = try #require(Bundle.main.bundleIdentifier)

    #expect(ThisDevice.caches == .cachesDirectory.appending(path: name))
    #expect(ThisDevice.temporary == .temporaryDirectory.appending(path: name))
    #expect(Aside.directory.path().hasPrefix(ThisDevice.temporary.path()))
  }
}
