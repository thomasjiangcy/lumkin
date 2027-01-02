import Foundation

nonisolated struct FailureWords: Equatable {
  typealias Words = LocalizedStringResource.Words

  let said: String
  var wait: String?
  var next: String?
  var detail: String?

  init(_ why: ModelFailure?, _ clock: Clock) {
    guard let why else {
      self.init(said: Words.failuresUnknown)
      return
    }
    guard let provider = why.provider else {
      self.init(said: Words.failuresModel, detail: why.message)
      return
    }
    let isPlan = provider.hasSuffix("_plan")
    let service = String(words: Self.service(of: provider))

    func waits(
      _ said: LocalizedStringResource, _ next: LocalizedStringResource = Words.failuresTryAgain
    ) -> Self {
      guard let resetAt = why.resetAt else { return Self(said: said, next: next) }
      return Self(
        said: said, wait: Words.failuresWaitUntil(time: clock.time(resetAt)),
        next: Words.failuresTryAgainThen)
    }

    switch why.reason {
    case "QuotaExhaustedError":
      self.init(
        said: isPlan
          ? Words.failuresPlanUsedUp(service: service)
          : Words.failuresAccountUsedUp(service: service),
        wait: why.resetAt.map { Words.failuresResets(when: clock.resets(at: $0)) },
        next: why.resetAt != nil
          ? Words.failuresCarryOnThen
          : isPlan
            ? Words.failuresCarryOnOnceReset : Words.failuresCheckBilling(service: service))
    case "AuthenticationError":
      self.init(
        said: isPlan
          ? Words.failuresPlanSignedOut(service: service)
          : Words.failuresKeyRefused(service: service),
        next: Words.failuresReconnectIt)
    case "RateLimitError":
      self = waits(Words.failuresTooManyRequests(service: service), Words.failuresWaitAMinute)
    case "InternalProviderError": self = waits(Words.failuresServiceProblem(service: service))
    case "NetworkError": self = waits(Words.failuresUnreachable(service: service))
    case "TimeoutError": self = waits(Words.failuresTookTooLong(service: service))
    case "ContentPolicyError":
      self.init(
        said: Words.failuresContentFilter(service: service), next: Words.failuresPutAnotherWay)
    case "BlankReply": self = waits(Words.failuresBlankReply(service: service))
    case "CutOff": self.init(said: Words.failuresCutOff, next: Words.failuresCarryOn)
    default:
      self = waits(Words.failuresNoAnswer(service: service))
      detail = why.message
    }
  }

  init(run name: String, _ why: ModelFailure?, _ clock: Clock) {
    let failure = why.map { Self($0, clock) }

    said = String(words: Words.failuresRun(name: name))
    wait = failure?.said
    next = failure?.wait
    detail = failure?.detail
  }

  private init(
    said: LocalizedStringResource, wait: LocalizedStringResource? = nil,
    next: LocalizedStringResource = Words.failuresTryAgain, detail: String? = nil
  ) {
    self.said = String(words: said)
    self.wait = wait.map { String(words: $0) }
    self.next = String(words: next)
    self.detail = detail
  }

  static let providers: Set = [
    "claude_plan", "chatgpt_plan", "anthropic_api", "openai_api", "google_api",
  ]

  static func service(of provider: String) -> LocalizedStringResource {
    switch provider {
    case "claude_plan": Words.servicesClaudePlan
    case "chatgpt_plan": Words.servicesChatgptPlan
    case "anthropic_api": Words.servicesAnthropicApi
    case "openai_api": Words.servicesOpenaiApi
    case "google_api": Words.servicesGoogle
    default: Words.servicesOther
    }
  }
}
