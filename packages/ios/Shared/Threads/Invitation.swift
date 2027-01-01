import Foundation

private typealias Words = LocalizedStringResource.Words

nonisolated protocol Timed {
  var starts: String { get }
  var ends: String { get }
  var timeZone: String? { get }
  var abroad: Bool { get }
  var nextDates: [String] { get }
  var lastDate: String? { get }
  var goesOn: Bool { get }
}

nonisolated struct Invitation: Decodable, Equatable, Timed {
  struct Guest: Decodable, Equatable {
    let name: String
    let email: String

    var shownName: String { name.isEmpty ? email : name }
    var initial: String { shownName.prefix(1).uppercased() }
  }

  let account: String
  var title: String
  var place: String
  var notes: String
  var starts: String
  var ends: String
  var timeZone: String?
  var abroad: Bool
  var nextDates: [String]
  var lastDate: String?
  var goesOn: Bool
  var videoCall: Bool
  var guests: [Guest]
  var alsoTold: [Guest]
}

nonisolated extension Timed {
  var weekday: String { format(starts, .dateTime.weekday(.abbreviated)) }

  var day: String {
    wall(starts).map { String(wallCalendar.component(.day, from: $0)) } ?? ""
  }

  func when(asOf now: Date) -> [String] {
    let last = last
    let (from, to) = (day(starts, asOf: now), day(last, asOf: now))

    guard let timeZone else {
      return [
        String(
          words: from == to ? Words.timesAllDay(day: from) : Words.timesRange(from: from, to: to))
      ]
    }
    let end = time(ends)
    let times = String(
      words: Words.timesRange(
        from: time(starts),
        to: from == to
          ? end : String(words: Words.timesDayTime(day: day(ends, asOf: now), time: end))))

    return [
      from,
      abroad
        ? String(words: Words.invitationInZone(times: times, zone: name(of: timeZone))) : times,
    ]
  }

  func repeats(asOf now: Date) -> String? {
    guard !nextDates.isEmpty else { return nil }
    let dates = nextDates.map { day($0, asOf: now) }.joined(separator: "; ")

    if let lastDate {
      return String(
        words: Words.invitationRepeatsUntil(dates: dates, day: day(lastDate, asOf: now)))
    }
    return String(
      words: goesOn
        ? Words.invitationRepeatsOn(dates: dates) : Words.invitationRepeats(dates: dates))
  }
}

nonisolated extension Invitation {
  var toldToo: String? {
    alsoTold.isEmpty
      ? nil
      : String(
        words: Words.invitationAlsoTold(
          who: alsoTold.map(\.shownName).joined(separator: ", ")))
  }

  var invited: String {
    let names = guests.map(\.shownName)
    let first = names.first ?? ""

    let words =
      switch names.count {
      case ...1: Words.invitationSentTo(who: first)
      case 2: Words.invitationSentToTwo(first: first, second: names[1])
      default: Words.invitationSentToOthers(who: first, count: names.count - 1)
      }
    return String(words: words)
  }
}

nonisolated private let wallCalendar = {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .gmt
  return calendar
}()

nonisolated private func wall(_ time: String) -> Date? {
  let whole = time.count == 10 ? "\(time)T00:00:00Z" : "\(time.prefix(16)):00Z"
  return try? Date(whole, strategy: .iso8601)
}

nonisolated extension Timed {
  private var last: String {
    guard let end = wall(ends), let start = wall(starts) else { return ends }
    let last = max(start, end.addingTimeInterval(-1))
    return String(last.formatted(.iso8601).prefix(16))
  }

  private func day(_ time: String, asOf now: Date) -> String {
    let isFar = wall(time).map { abs($0.timeIntervalSince(now)) > 300 * 86_400 } ?? false
    let style = Date.FormatStyle.dateTime.weekday(.wide).day().month(.wide)
    return format(time, isFar ? style.year() : style)
  }

  private func time(_ time: String) -> String { format(time, .dateTime.hour().minute()) }

  private func format(_ time: String, _ style: Date.FormatStyle) -> String {
    guard let date = wall(time) else { return time }
    var style = style
    style.timeZone = .gmt
    style.calendar = wallCalendar
    style.locale = Language.locale
    return date.formatted(style)
  }

  private func name(of zone: String) -> String {
    TimeZone(identifier: zone)?.localizedName(for: .generic, locale: Language.locale) ?? zone
  }
}
