nonisolated final class KeptWords {
  private var language: String?
  private var tools: [String: ToolWords] = [:]
  private var thoughts: [String: Step.Kind] = [:]

  func tool(
    _ id: String, in language: String? = Language.chosen, _ words: () -> ToolWords
  ) -> ToolWords {
    if language != self.language { tools = [:] }
    self.language = language
    return Self.keep(id, in: &tools, words)
  }

  func thought(_ id: String, _ read: () -> Step.Kind) -> Step.Kind {
    Self.keep(id, in: &thoughts, read)
  }

  private static func keep<Value>(
    _ id: String, in kept: inout [String: Value], _ make: () -> Value
  ) -> Value {
    if let known = kept[id] { return known }

    let value = make()
    kept[id] = value
    return value
  }
}
