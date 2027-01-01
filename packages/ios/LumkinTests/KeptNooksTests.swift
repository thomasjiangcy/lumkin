import Foundation
import Testing
import WebKit

@testable import Lumkin

@Suite(.serialized, .timeLimit(.minutes(1))) struct KeptNooksTests {
  @Test func downloadsItsPageOnlyOnceAndKeepsTheSignInOffTheDisk() async throws {
    for old in await WKWebsiteDataStore.allDataStoreIdentifiers {
      try await WKWebsiteDataStore.remove(forIdentifier: old)
    }
    let server = try await RealLumkin.connected()
    let kept = WKWebsiteDataStore(forIdentifier: UUID())
    let downloaded = """
      performance.getEntriesByType('resource').some(({ name, transferSize }) =>
        name.endsWith('.js') && transferSize > 0)
      """

    try await NooksTests.opening(on: server, kept: kept) { page, _ in
      let isDownloaded = try await page.read(downloaded)
      #expect(isDownloaded)
    }
    try await NooksTests.opening(on: server, kept: kept) { page, _ in
      let isDownloaded = try await page.read(downloaded)
      #expect(!isDownloaded)
    }

    let library = FileManager.default.enumerator(
      at: .libraryDirectory, includingPropertiesForKeys: nil)
    let written = (library?.compactMap { $0 as? URL } ?? []).filter { file in
      (try? Data(contentsOf: file))?.contains(Data(server.session.token.utf8)) == true
    }
    #expect(written == [])
  }
}
