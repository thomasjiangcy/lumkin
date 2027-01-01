import Testing

@testable import Lumkin

struct KeptWordsTests {
  @Test func makesTheWordsOfAStepOnceForEachLanguage() {
    let kept = KeptWords()
    var made = 0
    func words(_ id: String, in language: String) -> String {
      kept.tool(id, in: language) {
        made += 1
        return ToolWords("Reading \(language)", "Read \(language)")
      }.done
    }

    #expect(words("one", in: "en") == "Read en")
    #expect(words("one", in: "en") == "Read en")
    #expect(made == 1)
    #expect(words("two", in: "en") == "Read en")
    #expect(words("one", in: "zh-Hans") == "Read zh-Hans")
    #expect(made == 3)
  }
}
