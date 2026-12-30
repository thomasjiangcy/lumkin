import SwiftUI

struct FollowsNotifications: ViewModifier {
  let notifications: Notifications
  let threads: LiveThreads
  let server: LumkinServer

  @Environment(\.scenePhase) private var scenePhase

  func body(content: Content) -> some View {
    content
      .task(id: scenePhase) {
        if scenePhase == .active { await notifications.check() }
      }
      .task(id: news) {
        guard threads.changes > 0 else { return }

        await notifications.forget(where: threads.hasSeen)
        try? await notifications.refresh(from: server)
      }
      .task(id: Tapped(place: notifications.tapped, changes: threads.changes)) {
        await openTapped()
      }
  }

  private var news: News {
    News(
      permission: notifications.permission, token: notifications.token, changes: threads.changes)
  }

  private func openTapped() async {
    guard let place = notifications.tapped, threads.main.isLoaded else { return }

    do {
      try await threads.open(place)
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
