import SwiftUI

private func page(_ problem: Fit.Problem) -> UpdatePage {
  UpdatePage(problem: problem, updateApp: {}, updateLumkin: { _ in })
}

private func release(_ step: ReleaseNotice.Step) -> ReleaseNotice {
  ReleaseNotice(version: "0.33.0", running: "0.31.0", news: [], step: step)
}

let updating = [
  Case("Updating/app", page(.appIsOld)),
  Case("Updating/ready", page(.lumkinIsOld(canUpdate: true, release: release(.ready)))),
  Case("Updating/updating", page(.lumkinIsOld(canUpdate: true, release: release(.updating)))),
  Case("Updating/failed", page(.lumkinIsOld(canUpdate: true, release: release(.failed)))),
  Case("Updating/by-hand", page(.lumkinIsOld(canUpdate: true, release: nil))),
  Case("Updating/not-yours", page(.lumkinIsOld(canUpdate: false, release: nil))),
]
