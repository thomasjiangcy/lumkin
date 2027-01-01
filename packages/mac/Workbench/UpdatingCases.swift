import SwiftUI

private func page(_ problem: Fit.Problem, updates: Updates = Updates()) -> UpdatePage {
  UpdatePage(problem: problem, updates: updates, updateLumkin: { _ in })
}

private let looking = {
  let updates = Updates()
  updates.look = {}
  updates.update()
  return updates
}()

private let failed = {
  let updates = Updates()
  updates.update()
  return updates
}()

private func release(_ step: ReleaseNotice.Step) -> ReleaseNotice {
  ReleaseNotice(version: "0.33.0", running: "0.31.0", news: [], step: step)
}

let updating = [
  Case("Updating/app", page(.appIsOld)),
  Case(
    "Updating/app-unsent",
    UpdatePage(problem: .appIsOld, updates: Updates(), hasUnsent: true, updateLumkin: { _ in })),
  Case(
    "Updating/overdue",
    SampleScreen(
      main: Conversation(items: nookTalk, writing: Writing(draft: .constant(""))), update: {})),
  Case("Updating/app-looking", page(.appIsOld, updates: looking)),
  Case("Updating/app-failed", page(.appIsOld, updates: failed)),
  Case("Updating/ready", page(.lumkinIsOld(canUpdate: true, release: release(.ready)))),
  Case("Updating/updating", page(.lumkinIsOld(canUpdate: true, release: release(.updating)))),
  Case("Updating/failed", page(.lumkinIsOld(canUpdate: true, release: release(.failed)))),
  Case("Updating/by-hand", page(.lumkinIsOld(canUpdate: true, release: nil))),
  Case("Updating/not-yours", page(.lumkinIsOld(canUpdate: false, release: nil))),
]
