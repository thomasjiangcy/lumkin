import SwiftUI
import Testing

@testable import Lumkin

struct TalkingTests {
  @Test func aTapGoesHandsFree() {
    let talking = Talking()
    talking.press()
    #expect(talking.isDown)
    #expect(!talking.shows(Recorder(.recording, levels: [], length: 0)))

    talking.letGo(sends: true)
    #expect(talking.phase == .handsFree)
    talking.hold()
    #expect(talking.phase == .handsFree)
  }

  @Test func holdingSendsWhenLetGo() async throws {
    let talking = Talking()
    talking.press()
    try await until("It's held") { talking.phase == .holding }

    talking.letGo(sends: true)
    #expect(talking.phase == .letGo)
  }

  @Test func keepsRecordingWhenThereIsTooLittleToSend() {
    let talking = Talking(.holding)
    talking.letGo(sends: false)
    #expect(talking.phase == .handsFree)
  }

  @Test func slidingLeftCancels() {
    let talking = Talking(.holding)
    talking.slide(by: CGSize(width: -60, height: -20))
    #expect(talking.phase == .holding)
    #expect((talking.left, talking.up) == (60, 0))

    talking.slide(by: CGSize(width: -Talking.toCancel - 30, height: -20))
    #expect(talking.phase == .cancelled)
    talking.letGo(sends: true)
    #expect(talking.phase == .cancelled)
  }

  @Test func slidingUpGoesHandsFree() {
    let talking = Talking(.holding)
    talking.slide(by: CGSize(width: -20, height: -50))
    #expect(talking.phase == .holding)
    #expect((talking.left, talking.up) == (0, 50))

    talking.slide(by: CGSize(width: -20, height: -Talking.toHandsFree))
    #expect(talking.phase == .handsFree)
    talking.letGo(sends: true)
    #expect(talking.phase == .handsFree)
  }

  @Test func slidingBackChangesNothing() {
    let talking = Talking(.holding)
    talking.slide(by: CGSize(width: -90, height: 0))
    talking.slide(by: CGSize(width: 40, height: 30))
    #expect(talking.phase == .holding)
    #expect((talking.left, talking.up) == (0, 0))
  }

  @Test func slidingAtOnceCountsAsHolding() {
    let talking = Talking()
    talking.press()
    talking.slide(by: CGSize(width: -6, height: 0))
    #expect(talking.phase == .pressed)
    talking.slide(by: CGSize(width: -12, height: 0))
    #expect(talking.phase == .holding)
  }

  @Test func staysThereWhileItIsHeld() {
    let talking = Talking()
    let writing = Writing(draft: .constant("Typed meanwhile"), talking: talking)
    #expect(!writing.canRecord)
    talking.press()
    #expect(writing.canRecord)
  }

  @Test func showsTheRowAfterGoingHandsFreeAnotherWay() {
    let talking = Talking(.letGo)
    talking.goHandsFree()
    #expect(!talking.shows(Recorder(.recording, levels: [], length: 2)))
  }

  @Test func startsAfreshWithEachPress() {
    let talking = Talking(.cancelled, left: Talking.toCancel)
    talking.press()
    #expect(talking.phase == .pressed)
    #expect(talking.left == 0)
  }

  @Test(arguments: [
    (Talking.Phase.holding, Recorder.State.recording, true), (.holding, .held, false),
    (.letGo, .sending, true), (.letGo, .held, false), (.letGo, .idle, false),
    (.handsFree, .recording, false), (.cancelled, .recording, false),
  ])
  func showsTheBubbleOnlyWhileItIsHeldOrOnItsWay(
    _ phase: Talking.Phase, _ state: Recorder.State, _ isShown: Bool
  ) {
    #expect(Talking(phase).shows(Recorder(state, levels: [], length: 2)) == isShown)
  }
}
