import Foundation
import Testing

@testable import Lumkin

private let maya = Invitation.Guest(name: "Maya", email: "maya@example.com")
private let tom = Invitation.Guest(name: "", email: "tom@example.com")
private let written = Date(timeIntervalSince1970: 1_798_500_000)

private func dinner(_ change: (inout Invitation) -> Void = { _ in }) -> Invitation {
  var invitation = Invitation(
    account: "ana@example.com", title: "Dinner", place: "At home", notes: "",
    starts: "2027-01-09T19:00", ends: "2027-01-09T22:00", timeZone: "Asia/Tokyo", abroad: false,
    nextDates: [], lastDate: nil, goesOn: false, videoCall: false, guests: [maya], alsoTold: [])
  change(&invitation)
  return invitation
}

private func letter(_ invitation: Invitation, _ state: Letter.State = .waiting) -> Letter {
  Letter(id: "letter", action: .invitation(invitation), state: state, changedAt: written)
}

struct InvitationTests {
  private func lines(_ change: (inout Invitation) -> Void = { _ in }) -> [String] {
    letter(dinner(change)).when(since: nil).map(\.text)
  }

  @Test func writesTheWeekdayOut() throws {
    let usual = lines()

    #expect(usual.count == 2)
    #expect(usual[0].contains("Saturday"))
    #expect(usual[0].contains("9"))
    #expect(!usual[0].contains("2027"))
    #expect(
      lines { ($0.starts, $0.ends) = ("2028-01-09T19:00", "2028-01-09T22:00") }[0]
        .contains("2028"))
    #expect(lines { $0.ends = "2027-01-10T00:00" }[1].contains("Sunday") == false)
    #expect(lines { $0.ends = "2027-01-10T01:00" }[1].contains("Sunday"))
    #expect(lines { ($0.timeZone, $0.abroad) = ("Asia/Singapore", true) }[1].contains("Singapore"))
  }

  @Test func saysWholeDaysWithoutTimes() {
    let one = lines { ($0.timeZone, $0.starts, $0.ends) = (nil, "2027-02-05", "2027-02-06") }
    let several = lines { ($0.timeZone, $0.starts, $0.ends) = (nil, "2027-02-05", "2027-02-08") }

    #expect(one.count == 1)
    #expect(one[0].hasSuffix(", all day"))
    #expect(several.count == 1)
    #expect(several[0].contains("Friday") && several[0].contains("Sunday"))
  }

  @Test func namesTheNextDatesOfOneThatRepeats() {
    let dates = ["2027-01-16T19:00", "2027-01-23T19:00"]
    func repeats(_ change: (inout Invitation) -> Void) -> String {
      letter(dinner(change)).underTitle(since: nil)[0].text
    }

    #expect(repeats { $0.nextDates = dates }.hasPrefix("Then Saturday"))
    #expect(
      repeats { ($0.nextDates, $0.goesOn) = (dates, true) }.hasSuffix(", and so on"))
    #expect(
      repeats { ($0.nextDates, $0.lastDate) = (dates, "2027-03-13T19:00") }
        .contains(", and so on until Saturday"))
  }

  @Test func marksOnlyWhatIsNew() {
    let now = letter(
      dinner {
        $0.ends = "2027-01-09T23:00"
        $0.guests = [maya, tom]
        $0.videoCall = true
      })
    let before = letter(dinner())

    #expect(now.lines(since: before, showsFrom: true).map(\.isNew) == [false])
    #expect(now.when(since: before).map(\.isNew) == [false, true])
    #expect(!now.subject(since: before).isNew)
    #expect(now.underTitle(since: before).map(\.isNew) == [false, true])
    #expect([maya, tom].map { now.isNew($0, since: before) } == [false, true])
    #expect(!now.isNew(tom, since: nil))
  }

  @Test func saysHowItEndedInOneLine() {
    #expect(letter(dinner(), .done).folded == "Invited Maya")
    #expect(
      letter(dinner { $0.guests = [maya, tom] }, .done).folded == "Invited Maya and tom@example.com"
    )
    #expect(
      letter(dinner { $0.guests = [maya, tom, maya] }, .done).folded == "Invited Maya and 2 others")
    #expect(letter(dinner(), .dropped).folded == "Nobody was invited")
    #expect(
      dinner { $0.alsoTold = [maya, tom] }.toldToo == "Maya, tom@example.com will be told too")
  }

  @Test func drawsTheDayAndTheInitials() {
    #expect(dinner().weekday == "Sat")
    #expect(dinner().day == "9")
    #expect([maya, tom].map(\.initial) == ["M", "T"])
  }
}
