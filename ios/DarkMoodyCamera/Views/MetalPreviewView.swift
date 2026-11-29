import CoreImage
import Metal
import MetalKit
import SwiftUI

/// MTKView-backed preview that draws the graded frame every screen refresh.
struct MetalPreviewView: UIViewRepresentable {
    let camera: CameraManager

    func makeCoordinator() -> Coordinator {
        Coordinator(camera: camera)
    }

    func makeUIView(context: Context) -> MTKView {
        let view = MTKView(frame: .zero, device: context.coordinator.device)
        view.framebufferOnly = false
        view.colorPixelFormat = .bgra8Unorm
        view.preferredFramesPerSecond = 60
        view.isPaused = false
        view.enableSetNeedsDisplay = false
        view.autoResizeDrawable = true
        view.isOpaque = true
        view.clearColor = MTLClearColorMake(0, 0, 0, 1)
        view.delegate = context.coordinator
        context.coordinator.view = view
        return view
    }

    func updateUIView(_ uiView: MTKView, context: Context) {}

    static func dismantleUIView(_ uiView: MTKView, coordinator: Coordinator) {
        uiView.delegate = nil
    }

    final class Coordinator: NSObject, MTKViewDelegate {
        private let camera: CameraManager
        private let ciContext: CIContext
        private let commandQueue: MTLCommandQueue?
        private let colorSpace: CGColorSpace
        let device: MTLDevice?
        weak var view: MTKView?

        init(camera: CameraManager) {
            self.camera = camera
            let device = MTLCreateSystemDefaultDevice()
            self.device = device
            self.commandQueue = device?.makeCommandQueue()
            let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
            self.colorSpace = space
            if let device {
                self.ciContext = CIContext(mtlDevice: device,
                                           options: [.cacheIntermediates: true,
                                                     .workingColorSpace: space,
                                                     .outputColorSpace: space])
            } else {
                self.ciContext = CIContext(options: nil)
            }
            super.init()
        }

        func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

        func draw(in view: MTKView) {
            guard let image = camera.previewImage(),
                  let drawable = view.currentDrawable,
                  let commandBuffer = commandQueue?.makeCommandBuffer() else {
                return
            }

            let target = view.drawableSize
            let extent = image.extent
            guard target.width > 1, target.height > 1, extent.width > 1, extent.height > 1 else {
                return
            }

            let scale = max(target.width / extent.width, target.height / extent.height)
            let scaledWidth = extent.width * scale
            let scaledHeight = extent.height * scale
            let transform = CGAffineTransform(translationX: (target.width - scaledWidth) / 2,
                                              y: (target.height - scaledHeight) / 2)
                .scaledBy(x: scale, y: scale)
            let output = image.transformed(by: transform)

            ciContext.render(output,
                             to: drawable.texture,
                             commandBuffer: commandBuffer,
                             bounds: CGRect(origin: .zero, size: target),
                             colorSpace: colorSpace)
            commandBuffer.present(drawable)
            commandBuffer.commit()
        }
    }
}
