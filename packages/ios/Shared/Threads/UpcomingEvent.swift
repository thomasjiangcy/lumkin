import Foundation

nonisolated struct UpcomingEvent: Decodable, Equatable {
  let title: String
  let place: String
  let from: Date
  let to: Date
  let allDay: Bool
}
