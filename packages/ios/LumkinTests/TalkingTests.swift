import SwiftUI
import Testing

@testable import Lumkin

struct TalkingTests {
  @Test func aTapGoesHandsFree() {
    let talking = Talking()
    talking.press()
    #expect(talking.isDown)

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

  @Test func startsAfreshWithEachPress() {
    let talking = Talking(.cancelled, left: Talking.toCancel)
    talking.press()
    #expect(talking.phase == .pressed)
    #expect(talking.left == 0)
  }

  @Test(arguments: [true, false])
  func makesRoomInTheChatOnlyWhileTheBubbleIsThere(_ isBrief: Bool) async throws {
    let talking = Talking(.holding)
    let recorder = Recorder(.recording, levels: [0.5], length: 7)
    let chat = Chat()
    let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(
      rootView: Beside(chat: chat, talking: talking, recorder: recorder))
    window.makeKeyAndVisible()

    if isBrief {
      window.layoutIfNeeded()
    } else {
      try await until("There's room for it") { chat.tops.last ?? 0 < -44 }
    }
    talking.slide(by: CGSize(width: 0, height: -Talking.toHandsFree))
    try await Task.sleep(for: .seconds(.arrive * 2))
    #expect(chat.tops.last == 0)
  }

  @Test(arguments: [DynamicTypeSize.large, .accessibility3])
  func theBoxKeepsItsHeightWhileRecording(_ textSize: DynamicTypeSize) {
    func height(_ state: Recorder.State, _ phase: Talking.Phase = .handsFree) -> CGFloat {
      let writing = Writing(
        draft: .constant(""), recorder: Recorder(state, levels: [0.5], length: 7),
        talking: Talking(phase))
      let dock = Dock(writing: writing, label: "Write to Lumkin", isOffline: false, ground: .bg)
      return UIHostingController(rootView: dock.dynamicTypeSize(textSize))
        .sizeThatFits(in: CGSize(width: 393, height: 800)).height
    }

    let before = height(.idle, .waiting)
    #expect(height(.recording, .pressed) == before)
    #expect(height(.recording, .holding) == before)
    #expect(height(.recording) == before)
    #expect(height(.transcribing) == before)
    #expect(height(.held) == before)
    #expect(height(.sending, .letGo) == before)
  }
}

private final class Chat {
  var tops: [CGFloat] = []
}

private struct Beside: View {
  let chat: Chat
  let talking: Talking
  let recorder: Recorder

  var body: some View {
    VStack(spacing: 0) {
      Color.clear
        .onGeometryChange(for: CGFloat.self) {
          $0.frame(in: .named("place")).minY
        } action: {
          chat.tops.append($0)
        }
        .modifier(MakesRoom(talking: talking, recorder: recorder))
      Dock(
        writing: Writing(draft: .constant(""), recorder: recorder, talking: talking),
        label: "Write to Lumkin", isOffline: false, ground: .bg)
    }
    .coordinateSpace(.named("place"))
  }
}
