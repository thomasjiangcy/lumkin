nonisolated struct FailureWords: Equatable {
  let said: String
  var wait: String?
  var next: String?
  var detail: String?

  init(_ why: ModelFailure?, _ clock: Clock) {
    guard let why else {
      self.init(said: "Lumkin couldn't finish this.")
      return
    }
    guard let provider = why.provider else {
      self.init(said: "The model couldn't answer this.", detail: why.message)
      return
    }
    let isPlan = provider.hasSuffix("_plan")
    let name = Self.services[provider] ?? "The model"

    func waits(_ said: String, _ next: String = Self.tryAgain) -> Self {
      guard let resetAt = why.resetAt else { return Self(said: said, next: next) }
      return Self(
        said: said, wait: "It asked to wait until \(clock.time(resetAt)).",
        next: "Send a message then to try again.")
    }

    switch why.reason {
    case "QuotaExhaustedError":
      self.init(
        said: isPlan
          ? "You've reached your \(name) plan's usage limit."
          : "Your \(name) account is out of credit or over its limit.",
        wait: why.resetAt.map { "It resets \(clock.resets(at: $0))." },
        next: why.resetAt != nil
          ? "Send a message then to carry on."
          : isPlan
            ? "Send a message once it resets to carry on."
            : "Check your plan or billing with \(name), then send a message to try again.")
    case "AuthenticationError":
      self.init(
        said: isPlan
          ? "Lumkin isn't signed in to your \(name) plan any more."
          : "\(name) didn't accept Lumkin's connection.",
        next: "Reconnect it in your browser, then send a message to carry on.")
    case "RateLimitError":
      self = waits(
        "\(name) has had too many requests.", "Wait a minute, then send a message to try again.")
    case "InternalProviderError": self = waits("\(name) had a problem on its side.")
    case "NetworkError": self = waits("Lumkin couldn't reach \(name).")
    case "TimeoutError": self = waits("\(name) took too long to reply.")
    case "ContentPolicyError":
      self.init(
        said: "\(name)'s content filter stopped the reply.", next: "Try putting it another way.")
    default:
      self = waits("\(name) couldn't answer this.")
      detail = why.message
    }
  }

  init(run name: String, _ why: ModelFailure?, _ clock: Clock) {
    let words = why.map { Self($0, clock) }

    self.init(
      said: "\(name) didn't finish.", wait: words?.said, next: words?.wait, detail: words?.detail)
  }

  init(said: String, wait: String? = nil, next: String? = tryAgain, detail: String? = nil) {
    self.said = said
    self.wait = wait
    self.next = next
    self.detail = detail
  }

  private static let tryAgain = "Send a message to try again."

  private static let services = [
    "claude_plan": "Claude",
    "chatgpt_plan": "ChatGPT",
    "anthropic_api": "Anthropic",
    "openai_api": "OpenAI",
  ]
}
