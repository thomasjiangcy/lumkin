import SwiftUI

struct ReleaseCard: View {
  let release: ReleaseNotice
  let answer: (ReleaseNotice, ReleaseNotice.Answer) async throws -> Void
  let close: () -> Void

  var body: some View {
    QuestionCard(
      card: release.card,
      note: String(
        words: hasFailed ? .Words.releaseStillOn(version: running) : .Words.releaseTakes),
      no: .init(answer: .skip, words: .Words.buttonsNotNow),
      yes: .init(
        answer: ReleaseNotice.Answer.update,
        words: hasFailed ? .Words.buttonsTryAgain : .Words.releaseUpdate, isDefault: true),
      answer: { try await answer(release, $0) }, close: close
    ) {
      if !hasFailed && !release.news.isEmpty { news }
    }
  }

  private var hasFailed: Bool { release.step == .failed }

  private var running: String { ReleaseNotice.short(release.running) }

  private var news: some View {
    VStack(alignment: .leading, spacing: .space4) {
      Text(.Words.releaseNews(version: ReleaseNotice.short(release.version)))
        .foregroundStyle(.ink2)
      ForEach(release.news, id: \.self) { line in
        HStack(alignment: .firstTextBaseline, spacing: .space8) {
          Text(verbatim: "•").foregroundStyle(.ink3).accessibilityHidden(true)
          Text(line).foregroundStyle(.ink)
        }
      }
    }
    .font(.lumkinSmall)
    .padding(.bottom, .space4)
  }
}
