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

    /// Parses every preset's cube off the main thread, so the first switch to a preset
    /// does not spend a few hundred milliseconds on the main thread.
    func preload(_ presets: [Preset]) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            for preset in presets {
                _ = self.cube(named: preset.cubeResourceName)
            }
        }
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
        // Fade the graded result to alpha = amount, then lay it over the original.
        // CIColorMatrix works on unpremultiplied values, so only the alpha vector may be
        // scaled here: scaling RGB as well would multiply the colour by amount twice
        // (amount * amount) and darken every intermediate strength.
        guard let matrix = CIFilter(name: "CIColorMatrix") else { return graded }
        matrix.setValue(graded, forKey: kCIInputImageKey)
        matrix.setValue(CIVector(x: 0, y: 0, z: 0, w: amount), forKey: "inputAVector")
        guard let faded = matrix.outputImage else { return graded }
        return faded.composited(over: image)
    }

    // MARK: - Video composition

    /// Builds a composition that bakes the grade into playback and export.
    ///
    /// `AVMutableVideoComposition(asset:applyingCIFiltersWithHandler:)` hands the handler a
    /// `sourceImage` that is already in display orientation (the render context transform is
    /// applied) and sets `renderSize` / `frameDuration` from the track itself, so neither the
    /// track's preferredTransform nor a fixed frame rate may be applied here: doing so rotates
    /// portrait footage a second time and drops 60 fps media to 30 fps.
    func videoComposition(for asset: AVAsset, preset: Preset, intensity: CGFloat) -> AVMutableVideoComposition? {
        guard !asset.tracks(withMediaType: .video).isEmpty else { return nil }
        let engine = self

        return AVMutableVideoComposition(asset: asset, applyingCIFiltersWithHandler: { request in
            let source = request.sourceImage
            let graded = engine.apply(source, preset: preset, intensity: intensity)
                .cropped(to: source.extent)
            request.finish(with: graded, context: nil)
        })
    }

}
