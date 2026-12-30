import SwiftUI

private let service = """
  Hi,

  My car is booked in for its yearly service on Tuesday 5 January, but I can't make it that day any more.

  Would Thursday 7 January work instead? I could drop it off first thing in the morning and pick it up any time before you close. If Thursday is full, please let me know which other days you have that week.

  Thanks,
  Ana
  """

private let boiler = "Could you arrange that?"

private let renewal = """
  Dear Ms Okafor,

  Thank you for sending over the renewal for 14 Linden Road. We'd love to stay for another two years, and most of it looks right to us. There are four things we'd like to settle before we sign.

  First, the rent. The letter says it goes up by 6% in March. When we spoke in October we agreed on 4%, as the bathroom was out of use for most of the summer. Could you correct that in the contract?

  Second, the boiler. It has gone out five times since November, and the engineer who came on 12 December said the pump needs replacing. Could you arrange that?

  Third, the bedroom window still doesn't close all the way. We've kept it taped since the storm, but the room is cold and the frame is starting to swell. We're happy to be home whenever someone can look at it.

  Last, we'd like to repaint the hall ourselves, in white, and cover the cost. Please let us know if that's all right with you, or if you'd rather use your own painter.

  If it's easier to talk this through, we're both home most evenings after six. Otherwise we'll sign as soon as we get the corrected copy.

  With thanks,
  Ana and Sam Reyes
  """

private let renewalSubject =
  "Our lease renewal for 14 Linden Road, and the four things to settle before we sign"

private func letter(
  _ state: Letter.State, to: [String] = ["hello@northgarage.example"],
  copy: [String] = [], subject: String = "Moving my car's service", text: String = service,
  question: Letter.Question? = nil
) -> Letter {
  Letter(
    id: "letter",
    action: .email(
      Letter.Email(
        account: "ana@example.com", to: to, cc: copy, bcc: [], subject: subject,
        text: text)),
    state: state, question: question, changedAt: .now)
}

private let maya = Invitation.Guest(name: "Maya", email: "maya@example.com")
private let tom = Invitation.Guest(name: "Tom", email: "tom@example.com")

private func dinner(_ change: (inout Invitation) -> Void = { _ in }) -> Invitation {
  var invitation = Invitation(
    account: "ana@example.com", title: "Dinner at ours", place: "At home", notes: "",
    starts: "2027-01-09T19:00", ends: "2027-01-09T22:00", timeZone: "Asia/Tokyo", abroad: false,
    nextDates: [], lastDate: nil, goesOn: false, videoCall: false, guests: [maya, tom],
    alsoTold: [])
  change(&invitation)
  return invitation
}

private let swimming = dinner {
  $0.title = "Swimming lessons for the little ones, at the pool by the station"
  $0.place = "Riverside Pool, 3 Station Road"
  $0.notes = "Bring a towel and a pound for the locker.\n\nParking is free after nine."
  $0.starts = "2027-01-09T10:00"
  $0.ends = "2027-01-09T11:00"
  $0.timeZone = "Asia/Singapore"
  $0.abroad = true
  $0.nextDates = ["2027-01-16T10:00", "2027-01-23T10:00"]
  $0.lastDate = "2027-03-13T10:00"
  $0.videoCall = true
  $0.guests.append(Invitation.Guest(name: "", email: "someone.with.a.long.address@example.com"))
  $0.alsoTold = [Invitation.Guest(name: "Bo", email: "bo@example.com")]
}

private func letter(_ state: Letter.State, inviting invitation: Invitation) -> Letter {
  Letter(id: "letter", action: .invitation(invitation), state: state, changedAt: .now)
}

private let clinic = Letter.Record.Event(
  title: "Fertility clinic", place: "Shibuya", notes: "", starts: "2027-01-12T18:00",
  ends: "2027-01-12T19:00", timeZone: "Asia/Tokyo", abroad: false, nextDates: [], goesOn: false,
  calendar: Letter.Record.Calendar(name: "Family"))

private let physio = Letter.Record.Event(
  title: "Physiotherapy for the left knee",
  place: "Shibuya Sports Clinic, 3rd floor, 2-14-9 Dogenzaka, Shibuya City, Tokyo",
  notes: "Bring the referral and the last scan.\n\nThe side door is open after six.",
  starts: "2027-01-12T18:00", ends: "2027-01-12T19:00", timeZone: "Asia/Tokyo", abroad: false,
  nextDates: ["2027-01-19T18:00", "2027-01-26T18:00"], goesOn: true,
  calendar: Letter.Record.Calendar(name: "ana.tanaka@example.com"))

private func share(
  _ state: Letter.State, with group: String? = "The Lims",
  words: String = "Ana isn't free on the evening of 12 January.",
  why: String = "Cy asked who can make dinner.",
  record: Letter.Record? = .event(clinic), answer: String? = nil
) -> Letter {
  Letter(
    id: "letter",
    action: .share(
      Letter.Share(
        group: Letter.Share.Group(name: group), words: words, why: why, record: record)),
    state: state, answer: answer, changedAt: .now)
}

private func long(_ state: Letter.State, _ text: String = renewal) -> Letter {
  letter(
    state, to: ["okafor@linden.example"], copy: ["sam@example.com"], subject: renewalSubject,
    text: text)
}

private func shown(
  _ id: String, _ letter: Letter, since before: Letter? = nil, showsFrom: Bool = false,
  saying words: String = "How's this?"
) -> Case {
  Case(
    "letter/\(id)",
    LetterScreen(
      items: [
        you("1", "Can you write to them for me?"), lumkin("2", words),
        ThreadItem(id: "letter", kind: .letter(letter, since: before)),
      ], showsFrom: showsFrom))
}

private struct LetterScreen: View {
  let items: [ThreadItem]
  let showsFrom: Bool

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: items, writing: Writing(draft: .constant("")),
        letters: Letters(showsFrom: showsFrom)),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }
}

private struct Sending: View {
  @State private var sent: Letter

  init(sent: Letter) { _sent = State(initialValue: sent) }

  var body: some View {
    ReadingScreen(
      main: Conversation(
        items: [
          you("1", "Can you write to them for me?"), lumkin("2", "How's this?"),
          ThreadItem(id: "letter", kind: .letter(sent, since: nil)),
        ], writing: Writing(draft: .constant("")), letters: Letters(press: press)),
      side: nil, opened: nil, connection: .connected, lumkin: "lumkin.example.com",
      signOutFailed: .constant(false), actions: ReadingScreen.Actions())
  }

  private func press(_ letter: Letter, _ press: Letter.Press) {
    switch press {
    case .approve:
      become(.going)
      Task {
        try? await Task.sleep(for: .seconds(TimeInterval.undo))
        guard sent.state == .going else { return }
        become(.sending)
        try? await Task.sleep(for: .seconds(1))
        become(.done)
      }
    case .undo: become(.waiting)
    case .discard: become(.dropped)
    case .answer("always"): become(.asked)
    case .answer("back"): become(.waiting)
    case .answer: become(.done)
    }
  }

  private func become(_ state: Letter.State) {
    sent = Letter(id: sent.id, action: sent.action, state: state, changedAt: .now)
  }
}

private let question = Letter.Question(
  message: "To: hello@northgarage.example\n\nSubject: Moving my car's service",
  title: "Allow lumkin to use send_message for this recipient?",
  choices: [
    Letter.Question.Choice(value: "ALLOW_ONCE", label: "Allow once"),
    Letter.Question.Choice(
      value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient"),
    Letter.Question.Choice(value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool"),
    Letter.Question.Choice(value: "DENY_ONCE", label: "Don't allow"),
  ])

private let newQuestion = Letter.Question(
  message: "**Send to hello@northgarage.example?**\n\nIt will be sent from ana@example.com.",
  title: "Allow Lumkin to send this email?",
  choices: [
    Letter.Question.Choice(value: "ALLOW_ONCE", label: "Allow once"),
    Letter.Question.Choice(value: "ALLOW_TODAY", label: "Allow for today"),
    Letter.Question.Choice(value: "DENY_ONCE", label: "Don't allow"),
  ])

let letters = [
  shown("waiting", letter(.waiting)),
  shown("from one of two", letter(.waiting), showsFrom: true),
  shown("long", long(.waiting)),
  shown(
    "a little changed",
    long(
      .waiting, renewal.replacing(boiler, with: "Could you have that done by 15 January?")),
    since: long(.replaced), saying: "Added the date."),
  shown(
    "someone added",
    letter(.waiting, to: ["hello@northgarage.example", "bookings@northgarage.example"]),
    since: letter(.replaced), saying: "Added the bookings desk."),
  shown("asked", letter(.asked, question: question)),
  shown(
    "asked for several",
    letter(
      .asked, to: ["hello@northgarage.example", "bookings@northgarage.example"],
      question: question)),
  shown("asked something new", letter(.asked, question: newQuestion)),
  shown("going", letter(.going)),
  shown("failed", letter(.failed)),
  shown("sent", letter(.done)),
  shown("sent to several", long(.done)),
  shown("not sent", letter(.dropped)),
  shown("earlier version", long(.replaced)),
  shown("unsure", letter(.unsure)),
  shown("no subject", letter(.waiting, subject: "")),
  shown(
    "endless subject",
    letter(.waiting, subject: Array(repeating: renewalSubject, count: 3).joined(separator: ". "))),
  shown("invitation", letter(.waiting, inviting: dinner())),
  shown(
    "invitation later",
    letter(
      .waiting,
      inviting: dinner {
        $0.starts = "2027-01-09T19:30"
        $0.ends = "2027-01-09T22:30"
        $0.guests.append(Invitation.Guest(name: "Cy", email: "cy@example.com"))
      }),
    since: letter(.replaced, inviting: dinner()), saying: "Moved to 7:30, with Cy."),
  shown("invitation with everything", letter(.waiting, inviting: swimming), showsFrom: true),
  shown("invitation going", letter(.going, inviting: dinner())),
  shown("invitation sent", letter(.done, inviting: dinner())),
  shown("invitation discarded", letter(.dropped, inviting: dinner())),
  shown("share", share(.waiting)),
  shown(
    "share a lot",
    share(
      .waiting, with: "Cousins, their children and everyone coming to Hakone in March",
      words:
        "Ana's flight lands at Haneda at 16:40 on 12 March, so she can be at the station by about 18:30, and she has already booked the seven o'clock train for herself and the two girls.",
      why: "Cy is booking the taxi now and asked when everyone gets to the station that evening.")),
  shown("share from an email", share(.waiting, record: nil)),
  shown("share always", share(.asked)),
  shown("share always, repeating", share(.asked, record: .event(physio))),
  shown(
    "share always, a note",
    share(
      .asked,
      record: .note("Leo is allergic to nuts, and carries an injector in the green bag."))),
  shown("shared always", share(.done, answer: "record")),
  shown("shared calendar", share(.done, answer: "calendar")),
  shown("share going", share(.going)),
  shown("share failed", share(.failed)),
  shown("shared", share(.done)),
  shown("share not allowed", share(.dropped)),
  shown("share out of date", share(.outdated)),
  Case("letter/sharing for real", Sending(sent: share(.waiting))),
  Case("letter/sending for real", Sending(sent: long(.waiting))),
  Case("letter/inviting for real", Sending(sent: letter(.waiting, inviting: dinner()))),
]
