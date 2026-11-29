import AVFoundation
import CoreImage
import CoreMedia
import Foundation

/// Parses `.cube` files and applies them through Core Image.
final class LUTFilterEngine {

    struct Cube {
        let dimension: Int
        let data: Data
    }

    static let shared = LUTFilterEngine()

    private let colorSpace: CGColorSpace
    private let lock = NSLock()
    private var cache: [String: Cube] = [:]

    init() {
        colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    }

    // MARK: - Loading

    func cube(named name: String) -> Cube? {
        lock.lock()
        if let cached = cache[name] {
            lock.unlock()
            return cached
        }
        lock.unlock()

        guard let url = Bundle.main.url(forResource: name, withExtension: "cube"),
              let text = try? String(contentsOf: url, encoding: .utf8),
              let parsed = LUTFilterEngine.parse(text) else {
            return nil
        }

        lock.lock()
        cache[name] = parsed
        lock.unlock()
        return parsed
    }

    /// The `.cube` spec lists values with red varying fastest, which is also the
    /// order `CIColorCube` expects, so the values are copied straight through.
    static func parse(_ text: String) -> Cube? {
        var dimension = 0
        var values: [Float] = []
        values.reserveCapacity(33 * 33 * 33 * 4)

        text.enumerateLines { line, _ in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty || trimmed.hasPrefix("#") {
                return
            }
            if trimmed.hasPrefix("LUT_3D_SIZE") {
                let parts = trimmed.split(separator: " ")
                if let last = parts.last, let size = Int(String(last)) {
                    dimension = size
                }
                return
            }
            if trimmed.hasPrefix("TITLE") || trimmed.hasPrefix("DOMAIN") {
                return
            }
            let parts = trimmed.split(separator: " ")
            guard parts.count >= 3,
                  let r = Float(String(parts[0])),
                  let g = Float(String(parts[1])),
                  let b = Float(String(parts[2])) else {
                return
            }
            values.append(r)
            values.append(g)
            values.append(b)
            values.append(1.0)
        }

        guard dimension > 1, values.count == dimension * dimension * dimension * 4 else {
            return nil
        }
        let data = values.withUnsafeBufferPointer { buffer -> Data in
            Data(buffer: buffer)
        }
        return Cube(dimension: dimension, data: data)
    }

    // MARK: - Applying

    /// Applies the preset and blends it back over the original by `intensity` (0...1).
    func apply(_ image: CIImage, preset: Preset, intensity: CGFloat) -> CIImage {
        let amount = max(0, min(1, intensity))
        guard amount > 0.001, let cube = cube(named: preset.cubeResourceName) else {
            return image
        }
        guard let filter = CIFilter(name: "CIColorCubeWithColorSpace") else { return image }
        filter.setValue(image, forKey: kCIInputImageKey)
        filter.setValue(cube.dimension, forKey: "inputCubeDimension")
        filter.setValue(cube.data, forKey: "inputCubeData")
        filter.setValue(colorSpace, forKey: "inputColorSpace")
        guard let graded = filter.outputImage else { return image }
        if amount >= 0.999 {
            return graded
        }
        // Scale alpha (and premultiplied RGB) by the amount, then lay it over the original.
        guard let matrix = CIFilter(name: "CIColorMatrix") else { return graded }
        matrix.setValue(graded, forKey: kCIInputImageKey)
        matrix.setValue(CIVector(x: amount, y: 0, z: 0, w: 0), forKey: "inputRVector")
        matrix.setValue(CIVector(x: 0, y: amount, z: 0, w: 0), forKey: "inputGVector")
        matrix.setValue(CIVector(x: 0, y: 0, z: amount, w: 0), forKey: "inputBVector")
        matrix.setValue(CIVector(x: 0, y: 0, z: 0, w: amount), forKey: "inputAVector")
        matrix.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputBiasVector")
        guard let scaled = matrix.outputImage else { return graded }
        return scaled.composited(over: image)
    }

    // MARK: - Video composition

    /// Builds a composition that bakes the grade into playback and export,
    /// rotating the frame by the track's preferred transform first.
    func videoComposition(for asset: AVAsset, preset: Preset, intensity: CGFloat) -> AVMutableVideoComposition? {
        guard let track = asset.tracks(withMediaType: .video).first else { return nil }

        let transform = track.preferredTransform
        let naturalRect = CGRect(origin: .zero, size: track.naturalSize)
        let transformedRect = naturalRect.applying(transform)
        let renderSize = CGSize(width: abs(transformedRect.width).rounded(),
                                height: abs(transformedRect.height).rounded())
        guard renderSize.width > 0, renderSize.height > 0 else { return nil }
        let shift = CGAffineTransform(translationX: -transformedRect.origin.x,
                                      y: -transformedRect.origin.y)
        let outputRect = CGRect(origin: .zero, size: renderSize)
        let engine = self

        let composition = AVMutableVideoComposition(asset: asset, applyingCIFiltersWithHandler: { request in
            let oriented = request.sourceImage
                .transformed(by: transform)
                .transformed(by: shift)
            let graded = engine.apply(oriented, preset: preset, intensity: intensity)
            let cropped = graded.cropped(to: outputRect)
            request.finish(with: cropped, context: nil)
        })
        composition.renderSize = renderSize
        composition.frameDuration = CMTime(value: 1, timescale: 30)
        return composition
    }
}
