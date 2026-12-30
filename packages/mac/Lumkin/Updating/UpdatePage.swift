import SwiftUI

struct UpdatePage: View {
  let problem: Fit.Problem
  let updateApp: () -> Void
  let updateLumkin: (ReleaseNotice) async throws -> Void

  @State private var isAsking = false
  @State private var hasNotGoneThrough = false

  var body: some View {
    switch problem {
    case .appIsOld:
      SetupPage(
        title: String(words: .Words.releaseAppFirst), words: String(words: .Words.releaseAppTooOld)
      ) {
        Button(.Words.releaseUpdate, action: updateApp)
          .buttonStyle(.setup(.primary))
          .keyboardShortcut(.defaultAction)
      }
    case .lumkinIsOld(_, let release?): offer(release)
    case .lumkinIsOld(let canUpdate, nil):
      SetupPage(
        title: String(words: .Words.releaseLumkinFirst),
        words: String(words: canUpdate ? .Words.releaseByHand : .Words.releaseAskOwner)
      ) {}
    }
  }

  private func offer(_ release: ReleaseNotice) -> some View {
    SetupPage(
      title: release.card.title,
      words: release.step == .failed
        ? String(words: .Words.releaseStillOn(version: ReleaseNotice.short(release.running)))
        : String(words: .Words.releaseLumkinTooOld),
      problem: hasNotGoneThrough ? String(words: .Words.cardsFailed) : nil
    ) {
      if release.step != .updating {
        Button(
          release.step == .failed ? .Words.buttonsTryAgain : .Words.releaseUpdate
        ) {
          update(release)
        }
        .buttonStyle(.setup(.primary, busy: isAsking))
        .keyboardShortcut(.defaultAction)
        .disabled(isAsking)
      }
    }
    .onChange(of: release.step) { hasNotGoneThrough = false }
  }

  private func update(_ release: ReleaseNotice) {
    isAsking = true
    hasNotGoneThrough = false
    Task {
      defer { isAsking = false }

      do { try await updateLumkin(release) } catch { hasNotGoneThrough = true }
    }
  }
}
