import Foundation

private typealias Words = LocalizedStringResource.Words

nonisolated struct Clock {
  var now = Date.now
  var calendar = Calendar.current

  var greeting: String {
    switch calendar.component(.hour, from: now) {
    case 5..<12: String(localized: Words.helloMorning)
    case 12..<18: String(localized: Words.helloAfternoon)
    default: String(localized: Words.helloEvening)
    }
  }

  func day(of time: Date) -> Date { calendar.startOfDay(for: time) }

  func label(for time: Date) -> String {
    switch days(until: time) {
    case 0: String(localized: Words.timesToday)
    case 1: String(localized: Words.timesTomorrow)
    case -1: String(localized: Words.timesYesterday)
    default: format(time, .dateTime.weekday(.wide).day().month(.wide))
    }
  }

  func time(_ time: Date) -> String {
    format(time, .dateTime.hour().minute())
  }

  func resets(at time: Date) -> String {
    let days = days(until: time)

    if days <= 0 { return String(localized: Words.timesAt(time: self.time(time))) }
    let on = days < 7 ? Date.FormatStyle.dateTime.weekday(.wide) : .dateTime.day().month(.wide)
    return String(localized: Words.timesOnAt(day: format(time, on), time: self.time(time)))
  }

  func words(for event: UpcomingEvent, sentAt sent: Date) -> String {
    let (first, last) = (day(of: event.from), day(of: event.to.addingTimeInterval(-0.001)))
    let from = label(for: event.from)
    let words =
      if event.allDay {
        first == last
          ? Words.timesAllDay(day: from) : Words.timesRange(from: from, to: label(for: last))
      } else {
        Words.timesRange(
          from: at(event.from, dated: first != day(of: sent)),
          to: at(event.to, dated: first != last))
      }
    let when = String(localized: words)

    return event.place.isEmpty
      ? when : String(localized: Words.timesAtPlace(when: when, place: event.place))
  }

  private func at(_ time: Date, dated: Bool) -> String {
    dated
      ? String(localized: Words.timesDayTime(day: label(for: time), time: self.time(time)))
      : self.time(time)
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
