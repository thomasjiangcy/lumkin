import SwiftUI

struct UpdatePage: View {
  let problem: Fit.Problem
  let updates: Updates
  var hasUnsent = false
  let updateLumkin: (ReleaseNotice) async throws -> Void

  @Environment(\.openURL) private var openURL
  @State private var isAsking = false
  @State private var hasNotGoneThrough = false

  var body: some View {
    switch problem {
    case .appIsOld:
      SetupPage(
        title: String(words: updates.isLooking ? .Words.releaseUpdating : .Words.releaseAppFirst),
        words: String(words: hasUnsent ? .Words.releaseAppLosesUnsent : .Words.releaseAppTooOld),
        problem: updates.hasFailed ? String(words: .Words.cardsFailed) : nil
      ) {
        if !updates.isLooking {
          HStack(spacing: .space8) {
            if updates.hasFailed {
              Button(.Words.releaseDownload) { AppDownload.address.map { openURL($0) } }
                .buttonStyle(.setup(.quiet))
            }
            Button(.Words.releaseUpdate, action: updates.update)
              .buttonStyle(.setup(.primary))
              .keyboardShortcut(.defaultAction)
          }
        }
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
