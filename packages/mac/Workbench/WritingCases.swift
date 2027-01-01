import SwiftUI

private let long = """
  For the Karuizawa trip, could you put these in the notes:

  Pick up the car at nine, not ten, because the road by the lake closes at noon. \
  Grandma would like a room on the ground floor. Yui can't have nuts, so ask the inn about \
  breakfast before we book, and check whether they can keep the pram somewhere dry.

  And find somewhere for lunch on the way.
  """

private let asked = trip + [you("20", "Pick up the car at nine, not ten.")]
private let working = asked + [ThreadItem(id: "21", kind: .working(nil))]

private func written(
  _ draft: String = "", problem: String? = nil, isClosed: Bool = false, isWorking: Bool = false
) -> Writing {
  Writing(
    draft: .constant(draft), problem: problem, isClosed: isClosed, isWorking: isWorking)
}

let writing = [
  Case(
    "Writing/typed", Reading(main: trip, writing: written("Pick up the car at nine, not ten."))),
  Case("Writing/long", Reading(main: trip, writing: written(long))),
  Case("Writing/working", Reading(main: working, writing: written(isWorking: true))),
  Case(
    "Writing/working-typed",
    Reading(main: working, writing: written("And a cot", isWorking: true))),
  Case(
    "Writing/did-not-send",
    Reading(
      main: trip,
      writing: written(
        "Pick up the car at nine", problem: String(words: .Words.threadNotSent)))),
  Case(
    "Writing/offline",
    Reading(main: trip, connection: .lost, writing: written("Pick up the car at nine"))),
  Case("Writing/first-message", Reading(main: [])),
  Case("Writing/no-provider", Reading(main: [], writing: written(isClosed: true))),
  Case("Writing/thread", Reading(main: trip, opened: "3", sideWriting: written("The Prince"))),
]
