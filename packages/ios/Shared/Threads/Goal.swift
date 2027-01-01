import Foundation

nonisolated struct Goal: Equatable {
  let id: String
  let asked = UUID()
}
