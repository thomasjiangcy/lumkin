nonisolated struct LumkinVersion: Decodable, Equatable {
  let version: String
  let oldestApp: String
  let canUpdate: Bool
  let release: ReleaseNotice?
}
