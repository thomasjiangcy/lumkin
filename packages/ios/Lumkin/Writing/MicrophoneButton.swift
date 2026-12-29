import SwiftUI

struct MicrophoneButton: View {
  let size: CGFloat
  let writing: Writing

  @GestureState private var isTouched = false

  var body: some View {
    Icon(image: .mic, size: 20)
      .foregroundStyle(talking.isDown ? .onAccent : .ink2)
      .frame(width: size, height: size)
      .background(
        .accent.opacity(talking.isDown ? 1 : 0), in: .rect(cornerRadius: .cornerControl)
      )
      .animation(.press, value: talking.isDown)
      .contentShape(.rect.inset(by: -.space4))
      .gesture(touch)
      .onChange(of: isTouched) {
        if isTouched {
          talking.press()
          writing.record()
        } else {
          talking.letGo(sends: false)
        }
      }
      .onChange(of: writing.recorder?.state) { _, now in
        if now == .held { talking.letGo(sends: false) }
      }
      .onDisappear { talking.letGo(sends: false) }
      .opacity(isReady ? 1 : 0)
      .accessibilityElement()
      .accessibilityLabel(.Words.filesRecord)
      .accessibilityAddTraits([.isButton, .startsMediaSession])
      .accessibilityAction {
        talking.goHandsFree()
        writing.record()
      }
      .accessibilityHidden(!isReady)
      .disabled(!isReady)
      .transition(.opacity)
  }

  private var talking: Talking { writing.talking }

  private var touch: some Gesture {
    DragGesture(minimumDistance: 0, coordinateSpace: .global)
      .updating($isTouched) { _, isTouched, _ in isTouched = true }
      .onChanged { drag in
        guard talking.isDown else { return }

        talking.slide(by: drag.translation)
        if talking.phase == .cancelled { writing.cancelRecording() }
      }
      .onEnded { _ in
        let isDone = talking.phase == .holding && writing.recorder?.canSend == true
        talking.letGo(sends: writing.canSendRecording)
        if talking.phase == .letGo {
          writing.sendRecording()
        } else if isDone {
          writing.recorder?.hold()
        }
      }
  }

  private var isReady: Bool { !writing.isRecording || talking.isDown }
}
