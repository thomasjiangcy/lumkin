import SwiftUI

struct FollowsNotifications: ViewModifier {
  let notifications: Notifications
  let lumkin: LiveLumkin
  let server: LumkinServer

  @Environment(\.scenePhase) private var scenePhase

  func body(content: Content) -> some View {
    content
      .task(id: scenePhase) {
        if scenePhase == .active { await notifications.check() }
      }
      .task(id: news) {
        guard lumkin.changes > 0 else { return }

        await notifications.forget(where: lumkin.hasSeen)
        try? await notifications.refresh(from: server)
      }
      .task(id: Tapped(place: notifications.tapped, changes: lumkin.changes)) {
        await openTapped()
      }
  }

  private var news: News {
    News(
      permission: notifications.permission, token: notifications.token, changes: lumkin.changes)
  }

  private func openTapped() async {
    guard let place = notifications.tapped, lumkin.threads.main.isLoaded else { return }

    do {
      try await lumkin.threads.open(place)
      notifications.tapped = nil
    } catch LumkinServer.Failure.unexpected(status: 404) {
      notifications.tapped = nil
    } catch {}
  }
}

private nonisolated struct News: Equatable {
  let permission: Phone.Permission?
  let token: String?
  let changes: Int
}

private nonisolated struct Tapped: Equatable {
  let place: Notice.Place?
  let changes: Int
}
