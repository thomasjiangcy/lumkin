import Foundation

nonisolated struct Clock {
  var now = Date.now
  var calendar = Calendar.current

  var greeting: String {
    switch calendar.component(.hour, from: now) {
    case 5..<12: "Good morning."
    case 12..<18: "Good afternoon."
    default: "Good evening."
    }
  }

  func day(of time: Date) -> Date { calendar.startOfDay(for: time) }

  func label(for time: Date) -> String {
    switch days(until: time) {
    case 0: "Today"
    case 1: "Tomorrow"
    case -1: "Yesterday"
    default: format(time, .dateTime.weekday(.wide).day().month(.wide))
    }
  }

  func time(_ time: Date) -> String {
    format(time, .dateTime.hour().minute())
  }

  func resets(at time: Date) -> String {
    let at = "at \(self.time(time))"
    let days = days(until: time)

    if days <= 0 { return at }
    let on = days < 7 ? Date.FormatStyle.dateTime.weekday(.wide) : .dateTime.day().month(.wide)
    return "on \(format(time, on)) \(at)"
  }

  func words(for event: UpcomingEvent, sentAt sent: Date) -> String {
    let (first, last) = (day(of: event.from), day(of: event.to.addingTimeInterval(-0.001)))
    let from = label(for: event.from)

    if event.allDay {
      return first == last ? "\(from), all day" : "\(from) to \(label(for: last))"
    }
    let starts = first == day(of: sent) ? "" : "\(from), "
    let ends = first == last ? "" : "\(label(for: event.to)), "
    return "\(starts)\(time(event.from)) to \(ends)\(time(event.to))"
  }

  private func days(until time: Date) -> Int {
    calendar.dateComponents([.day], from: day(of: now), to: day(of: time)).day ?? 0
  }

  private func format(_ time: Date, _ style: Date.FormatStyle) -> String {
    var style = style
    style.timeZone = calendar.timeZone
    style.calendar = calendar
    style.locale = calendar.locale ?? .autoupdatingCurrent
    return time.formatted(style)
  }
}
