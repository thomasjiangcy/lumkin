import Metal
import QuartzCore
import SwiftUI

private struct Look {
  let name: String
  var appearance = NSAppearance.Name.aqua
  var language = "en"
  var size = CGSize(width: 1120, height: 780)
}

private let looks = [
  Look(name: "light"),
  Look(name: "dark", appearance: .darkAqua),
  Look(name: "chinese", language: "zh-Hans"),
  Look(name: "small", size: CGSize(width: 480, height: 440)),
]

private struct NoPicture: Error {}

func takePictures(in folder: URL) async {
  do {
    let wanted = UserDefaults.standard.string(forKey: "only") ?? ""
    for shown in cases where shown.id.hasPrefix(wanted) {
      for look in looks {
        Language.follow(look.language)
        let file = folder.appending(path: "\(shown.id)/\(look.name).png")
        try FileManager.default.createDirectory(
          at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try await picture(of: shown, look).write(to: file)
      }
    }
  } catch {
    fatalError("Couldn't save the pictures: \(error)")
  }
  Language.follow(nil)
  exit(0)
}

private func picture(of shown: Case, _ look: Look) async throws -> Data {
  let window = NSWindow(
    contentRect: CGRect(origin: .zero, size: look.size), styleMask: .borderless,
    backing: .buffered, defer: false)
  let screen = NSHostingView(rootView: shown.screen.followsLanguage())
  screen.wantsLayer = true
  window.isReleasedWhenClosed = false
  window.appearance = NSAppearance(named: look.appearance)
  window.contentView = screen
  window.setContentSize(look.size)
  window.orderBack(nil)
  defer { window.close() }
  try await Task.sleep(for: .milliseconds(200))

  guard let layer = screen.layer else { throw NoPicture() }
  window.contentView = nil
  return try await drawn(layer, look.size)
}

private func drawn(_ layer: CALayer, _ size: CGSize) async throws -> Data {
  let scale = 2
  let (width, height) = (Int(size.width) * scale, Int(size.height) * scale)
  let kind = MTLTextureDescriptor.texture2DDescriptor(
    pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
  kind.usage = [.renderTarget, .shaderRead]
  guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
    let texture = device.makeTexture(descriptor: kind),
    let colors = CGColorSpace(name: CGColorSpace.sRGB)
  else { throw NoPicture() }

  let page = CALayer()
  page.bounds = CGRect(x: 0, y: 0, width: width, height: height)
  page.anchorPoint = .zero
  layer.removeFromSuperlayer()
  layer.anchorPoint = .zero
  layer.position = .zero
  layer.transform = CATransform3DMakeScale(CGFloat(scale), CGFloat(scale), 1)
  page.addSublayer(layer)

  let renderer = CARenderer(
    mtlTexture: texture,
    options: [kCARendererColorSpace: colors, kCARendererMetalCommandQueue: queue])
  renderer.layer = page
  renderer.bounds = page.bounds
  CATransaction.flush()
  renderer.beginFrame(atTime: CACurrentMediaTime(), timeStamp: nil)
  renderer.addUpdate(page.bounds)
  renderer.render()
  renderer.endFrame()
  if let done = queue.makeCommandBuffer() {
    done.commit()
    await done.completed()
  }

  guard
    let image = CIImage(mtlTexture: texture, options: [.colorSpace: colors]),
    let picture = CIContext().pngRepresentation(of: image, format: .RGBA8, colorSpace: colors)
  else { throw NoPicture() }
  return picture
}
