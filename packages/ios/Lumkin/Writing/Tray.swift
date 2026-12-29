import SwiftUI

struct Attached: Identifiable {
  enum State: Equatable {
    case ready
    case uploading(Double)
    case failed(String, canRetry: Bool)
  }

  let id: String
  var name: String
  var about = ""
  var photo: UIImage?
  var isPicture = false
  var isVideo = false
  var state = State.ready
  var file: SentFile?

  var isUploading: Bool {
    if case .uploading = state { true } else { false }
  }

  var hasFailed: Bool {
    if case .failed = state { true } else { false }
  }
}

struct Tray: View {
  let files: [Attached]
  var isShared = false
  let remove: (Attached.ID) -> Void
  let retry: (Attached.ID) -> Void

  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: .space12) {
        ForEach(files) { file in
          AttachedFile(file: file, picture: isShared ? 96 : 56, retry: { retry(file.id) })
            .overlay(alignment: .topTrailing) {
              if !isShared || files.count > 1 || file.hasFailed {
                RemoveButton(name: file.name) { remove(file.id) }
              }
            }
            .transition(.opacity.combined(with: .scale(still ? 1 : 0.95)))
        }
      }
      .padding([.horizontal, .top], .space12)
      .padding(.bottom, .space4)
      .animation(.change, value: files.map(\.id))
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    .defaultScrollAnchor(.trailing, for: .sizeChanges)
    .clipShape(.rect(topLeadingRadius: .cornerCard, topTrailingRadius: .cornerCard))
  }
}

private struct AttachedFile: View {
  let file: Attached
  let retry: () -> Void

  @ScaledMetric private var size = 56
  @ScaledMetric private var widest = 240
  @ScaledMetric private var picture: CGFloat

  init(file: Attached, picture: CGFloat, retry: @escaping () -> Void) {
    self.file = file
    self.retry = retry
    _picture = ScaledMetric(wrappedValue: picture)
  }

  var body: some View {
    if case .failed(_, canRetry: true) = file.state {
      Button(action: retry) { card }
        .buttonStyle(.quietPress)
        .accessibilityHint(.Words.filesTriesAgain)
    } else if file.isPicture, failure == nil {
      Rectangle()
        .fill(.line)
        .frame(width: picture, height: picture)
        .overlay {
          if let photo = file.photo {
            Image(uiImage: photo).resizable().scaledToFill().transition(.opacity)
          }
        }
        .animation(.change, value: file.photo == nil)
        .overlay { if file.isVideo { PlayMark(size: 24) } }
        .opacity(file.isUploading ? 0.55 : 1)
        .overlay(alignment: .bottom) { progress }
        .background(.bg)
        .clipShape(.rect(cornerRadius: .cornerControl))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(file.name)
    } else {
      card
    }
  }

  private var card: some View {
    HStack(spacing: .space8) {
      Icon(image: mark, size: 18)
        .foregroundStyle(.ink2)
        .frame(width: size - 16, height: size - 16)
        .background(.surface, in: .rect(cornerRadius: .cornerControl))
      VStack(alignment: .leading, spacing: 0) {
        Text(file.name).font(.lumkinSmall).truncationMode(.middle)
        Text(failure ?? file.about)
          .font(.lumkinNote)
          .foregroundStyle(failure == nil ? .ink2 : .danger)
      }
      .lineLimit(1)
      .opacity(file.isUploading ? 0.55 : 1)
    }
    .foregroundStyle(.ink)
    .padding(.leading, .space8)
    .padding(.trailing, .space16)
    .frame(maxWidth: widest, minHeight: size, alignment: .leading)
    .overlay(alignment: .bottom) { progress }
    .background(.bg, in: .rect(cornerRadius: .cornerControl))
    .overlay {
      if failure != nil {
        RoundedRectangle(cornerRadius: .cornerControl).strokeBorder(.dangerLine)
      }
    }
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private var progress: some View {
    if case .uploading(let done) = file.state {
      Capsule()
        .fill(.line)
        .overlay {
          GeometryReader { bar in
            Capsule().fill(.accent).frame(width: bar.size.width * done)
          }
        }
        .frame(height: 3)
        .padding(.space6)
        .animation(.change, value: done)
        .transition(.opacity)
        .accessibilityElement()
        .accessibilityLabel(.Words.filesUploading)
        .accessibilityValue(done.formatted(.percent.precision(.fractionLength(0))))
    }
  }

  private var mark: ImageResource {
    if case .failed(_, canRetry: true) = file.state { .rotateCw } else { .fileText }
  }

  private var failure: String? {
    if case .failed(let words, _) = file.state { words } else { nil }
  }
}

private struct RemoveButton: View {
  let name: String
  let remove: () -> Void

  var body: some View {
    Button(action: remove) {
      Icon(image: .X, size: 12)
        .foregroundStyle(.surface)
        .frame(width: 22, height: 22)
        .background(.ink, in: .circle)
        .background { Circle().stroke(.surface, lineWidth: 4) }
        .contentShape(.circle.inset(by: -.space8))
    }
    .buttonStyle(.quietPress)
    .dynamicTypeSize(.large)
    .offset(x: .space8, y: -.space8)
    .accessibilityLabel(.Words.filesRemove(name: name))
  }
}
