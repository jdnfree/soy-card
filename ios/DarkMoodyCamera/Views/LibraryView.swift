import AVFoundation
import AVKit
import CoreImage
import Photos
import PhotosUI
import SwiftUI
import UIKit

/// Import a photo or a video from the library, grade it, and save it back.
struct LibraryView: View {
    @Environment(\.dismiss) private var dismiss

    @State private var pickerItem: PhotosPickerItem?
    @State private var presetIndex = 0
    @State private var intensity: Double = 1
    @State private var stillImage: UIImage?
    @State private var previewImage: UIImage?
    @State private var videoAsset: AVAsset?
    @State private var player: AVPlayer?
    @State private var isWorking = false
    @State private var message: String?
    @State private var refreshTask: Task<Void, Never>?

    private let engine = LUTFilterEngine.shared

    /// One rendering context for the whole view: a stored CIContext in a View struct
    /// is rebuilt every time SwiftUI re-creates the value.
    private static let ciContext: CIContext = {
        let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        return CIContext(options: [.cacheIntermediates: false,
                                   .workingColorSpace: space,
                                   .outputColorSpace: space])
    }()

    /// Preview renders stay small; only the saved copy is rendered at full size.
    private static let previewMaxEdge: CGFloat = 1600

    @Namespace private var presetNS

    private var preset: Preset {
        Preset.all[min(max(presetIndex, 0), Preset.all.count - 1)]
    }

    private var hasVideo: Bool { videoAsset != nil }
    private var hasImage: Bool { stillImage != nil }

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.background.ignoresSafeArea()

                VStack(spacing: 0) {
                    previewArea
                    controls
                }
                .disabled(isWorking)
            }
            .overlay(alignment: .top) {
                if isWorking {
                    ProgressView()
                        .progressViewStyle(.linear)
                        .tint(Color.white.opacity(0.85))
                }
            }
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button {
                        Haptics.lightTap()
                        dismiss()
                    } label: {
                        Text("닫기").font(Theme.label).foregroundColor(Theme.labelDim)
                    }
                    .accessibilityLabel("닫기")
                }
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        primaryAction()
                    } label: {
                        Text(primaryTitle)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundColor(canAct && !isWorking ? Theme.foreground : Theme.dim.opacity(0.5))
                    }
                    .disabled(!canAct || isWorking)
                    .accessibilityLabel(primaryTitle)
                }
            }
            .toolbarBackground(Theme.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
        }
        .preferredColorScheme(.dark)
        .onChange(of: pickerItem) { item in
            guard let item else { return }
            load(item)
        }
        .onChange(of: presetIndex) { _ in
            applyChanges(rebuildPlayer: true)
        }
        .onChange(of: intensity) { _ in
            scheduleStillRefresh()
        }
        .overlay(alignment: .bottom) {
            if let message {
                Text(message)
                    .font(.system(size: 12))
                    .foregroundColor(Theme.foreground)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().stroke(Theme.line, lineWidth: 1))
                    .padding(.bottom, 150)
                    .onTapGesture { self.message = nil }
            }
        }
    }

    private var canAct: Bool {
        if hasImage { return previewImage != nil }
        if hasVideo { return true }
        return false
    }

    private var primaryTitle: String {
        if hasImage { return "사진첩에 저장" }
        if hasVideo { return "영상 내보내기" }
        return "저장"
    }

    // MARK: - Views

    private var previewArea: some View {
        ZStack {
            Color.black
            if let previewImage {
                Image(uiImage: previewImage)
                    .resizable()
                    .scaledToFit()
            } else if let player {
                VideoPlayer(player: player)
            } else {
                VStack(spacing: 12) {
                    Text("사진이나 영상을 불러오세요")
                        .font(.system(size: 13))
                        .foregroundColor(Theme.dim)
                    PhotosPicker(selection: $pickerItem,
                                 matching: .any(of: [.images, .videos]),
                                 photoLibrary: .shared()) {
                        Text("불러오기")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundColor(Theme.foreground)
                            .padding(.horizontal, 20)
                            .padding(.vertical, 10)
                            .overlay(Capsule().stroke(Theme.line, lineWidth: 1))
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            GlassPanel {
                VStack(alignment: .leading, spacing: 12) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 20) {
                            ForEach(Array(Preset.all.enumerated()), id: \.element.id) { index, item in
                                PresetChip(preset: item,
                                           isSelected: index == presetIndex,
                                           namespace: presetNS) {
                                    selectPreset(index)
                                }
                            }
                        }
                        .padding(.vertical, 2)
                        .padding(.trailing, 4)
                    }

                    MinimalSlider(title: "강도",
                                  value: $intensity,
                                  range: 0...1,
                                  display: "\(Int((intensity * 100).rounded()))") { editing in
                        if !editing {
                            applyChanges(rebuildPlayer: true)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)

            HStack {
                PhotosPicker(selection: $pickerItem,
                             matching: .any(of: [.images, .videos]),
                             photoLibrary: .shared()) {
                    Text("다른 파일")
                        .font(Theme.label)
                        .foregroundColor(Theme.labelDim)
                }
                .accessibilityLabel("다른 사진이나 영상 고르기")
                Spacer()
                if hasVideo {
                    Text("내보내기는 처음부터 끝까지 재생하며 저장합니다")
                        .font(.system(size: 10))
                        .foregroundColor(Theme.dim.opacity(0.8))
                }
            }
            .padding(.horizontal, 16)
        }
        .padding(.top, 12)
        .padding(.bottom, 10)
        .background(Theme.background)
    }

    // MARK: - Loading

    private func load(_ item: PhotosPickerItem) {
        // Clear so picking the same item again still fires onChange.
        defer { pickerItem = nil }
        guard let identifier = item.itemIdentifier else {
            message = "이 항목의 사진첩 식별자를 읽지 못했습니다. 사진첩 접근을 허용해 주세요."
            return
        }
        isWorking = true
        Task {
            let status = await requestReadAccess()
            guard status == .authorized || status == .limited else {
                await MainActor.run {
                    isWorking = false
                    message = "사진첩 접근 권한이 필요합니다."
                }
                return
            }
            let assets = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil)
            guard let asset = assets.firstObject else {
                await MainActor.run {
                    isWorking = false
                    message = "사진을 찾지 못했습니다."
                }
                return
            }

            if asset.mediaType == .video {
                let asset2 = await requestAVAsset(for: asset)
                await MainActor.run {
                    isWorking = false
                    guard let asset2 else {
                        message = "영상을 불러오지 못했습니다."
                        return
                    }
                    stillImage = nil
                    previewImage = nil
                    videoAsset = asset2
                    rebuildPlayer()
                }
            } else {
                let data = await requestImageData(for: asset)
                await MainActor.run {
                    isWorking = false
                    guard let data, let raw = UIImage(data: data) else {
                        message = "사진을 불러오지 못했습니다."
                        return
                    }
                    let fixed = LibraryView.normalized(raw)
                    stillImage = fixed
                    videoAsset = nil
                    player?.pause()
                    player = nil
                    renderStillPreview()
                }
            }
        }
    }

    private func requestReadAccess() async -> PHAuthorizationStatus {
        await withCheckedContinuation { continuation in
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
                continuation.resume(returning: status)
            }
        }
    }

    private func requestAVAsset(for asset: PHAsset) async -> AVAsset? {
        let once = ResumeOnce()
        return await withCheckedContinuation { continuation in
            let options = PHVideoRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .highQualityFormat
            PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { avAsset, _, _ in
                if once.claim() {
                    continuation.resume(returning: avAsset)
                }
            }
        }
    }

    private func requestImageData(for asset: PHAsset) async -> Data? {
        let once = ResumeOnce()
        return await withCheckedContinuation { continuation in
            let options = PHImageRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .highQualityFormat
            options.version = .current
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
                if once.claim() {
                    continuation.resume(returning: data)
                }
            }
        }
    }

    // MARK: - Rendering

    private func selectPreset(_ index: Int) {
        let clamped = min(max(index, 0), Preset.all.count - 1)
        guard clamped != presetIndex else { return }
        Haptics.select()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
            presetIndex = clamped
        }
    }

    private func scheduleStillRefresh() {
        refreshTask?.cancel()
        refreshTask = Task {
            try? await Task.sleep(nanoseconds: 120_000_000)
            if Task.isCancelled { return }
            await MainActor.run {
                applyChanges(rebuildPlayer: false)
            }
        }
    }

    private func applyChanges(rebuildPlayer: Bool) {
        if stillImage != nil {
            renderStillPreview()
        }
        if rebuildPlayer && videoAsset != nil {
            self.rebuildPlayer()
        }
    }

    private func renderStillPreview() {
        guard let stillImage, let cgImage = stillImage.cgImage else { return }
        let input = CIImage(cgImage: cgImage)
        let source = LibraryView.downscaled(input, maxEdge: LibraryView.previewMaxEdge)
        let graded = engine.apply(source, preset: preset, intensity: CGFloat(intensity))
        guard let output = LibraryView.ciContext.createCGImage(graded, from: source.extent) else { return }
        previewImage = UIImage(cgImage: output, scale: 1, orientation: .up)
    }

    /// Keeps preview renders cheap: a 48MP original never renders full size just to be shown.
    private static func downscaled(_ image: CIImage, maxEdge: CGFloat) -> CIImage {
        let extent = image.extent
        let longest = max(extent.width, extent.height)
        guard longest.isFinite, longest > maxEdge, longest > 0 else { return image }
        let factor = maxEdge / longest
        return image.transformed(by: CGAffineTransform(scaleX: factor, y: factor))
    }

    private func rebuildPlayer() {
        guard let asset = videoAsset else { return }
        let previous = player
        let time = previous?.currentTime()
        let wasPlaying = (previous?.rate ?? 0) > 0

        let item = AVPlayerItem(asset: asset)
        item.videoComposition = engine.videoComposition(for: asset,
                                                        preset: preset,
                                                        intensity: CGFloat(intensity))
        let newPlayer = AVPlayer(playerItem: item)
        if let time, time.seconds.isFinite, time.seconds > 0 {
            newPlayer.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        previous?.pause()
        player = newPlayer
        if wasPlaying {
            newPlayer.play()
        }
    }

    // MARK: - Saving

    private func primaryAction() {
        if hasImage {
            saveStill()
        } else if hasVideo {
            exportVideo()
        }
    }

    private func saveStill() {
        guard let stillImage, let cgImage = stillImage.cgImage else { return }
        let preset = self.preset
        let intensityValue = CGFloat(intensity)
        isWorking = true
        Task {
            let rendered = await LibraryView.renderFullSize(cgImage,
                                                            preset: preset,
                                                            intensity: intensityValue)
            guard let rendered else {
                await MainActor.run {
                    isWorking = false
                    message = "사진을 만들지 못했습니다."
                    Haptics.error()
                }
                return
            }
            let saved = await LibraryView.saveImageToLibrary(rendered)
            await MainActor.run {
                isWorking = false
                message = saved ? "사진첩에 저장했습니다." : "저장하지 못했습니다."
                if saved { Haptics.success() } else { Haptics.error() }
            }
        }
    }

    /// The saved copy is graded at the original resolution, off the main thread.
    private static func renderFullSize(_ cgImage: CGImage,
                                       preset: Preset,
                                       intensity: CGFloat) async -> UIImage? {
        await withCheckedContinuation { (continuation: CheckedContinuation<UIImage?, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                let input = CIImage(cgImage: cgImage)
                let graded = LUTFilterEngine.shared.apply(input, preset: preset, intensity: intensity)
                guard let output = LibraryView.ciContext.createCGImage(graded, from: input.extent) else {
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: UIImage(cgImage: output))
            }
        }
    }

    private func exportVideo() {
        guard let asset = videoAsset else { return }
        isWorking = true
        player?.pause()
        Task {
            do {
                guard let composition = engine.videoComposition(for: asset,
                                                                preset: preset,
                                                                intensity: CGFloat(intensity)) else {
                    throw ExportFailure.failed("영상 트랙을 읽지 못했습니다.")
                }
                let url = try await runExport(asset: asset, composition: composition)
                let saved = await LibraryView.saveVideoToLibrary(url)
                await MainActor.run {
                    isWorking = false
                    message = saved ? "영상을 사진첩에 저장했습니다." : "저장하지 못했습니다."
                    if saved { Haptics.success() } else { Haptics.error() }
                }
            } catch {
                await MainActor.run {
                    isWorking = false
                    message = (error as? LocalizedError)?.errorDescription ?? "내보내지 못했습니다."
                    Haptics.error()
                }
            }
        }
    }

    private func runExport(asset: AVAsset, composition: AVVideoComposition) async throws -> URL {
        guard let session = AVAssetExportSession(asset: asset,
                                                 presetName: AVAssetExportPresetHighestQuality) else {
            throw ExportFailure.failed("내보내기를 준비하지 못했습니다.")
        }
        let fileType: AVFileType = session.supportedFileTypes.contains(.mp4) ? .mp4 : .mov
        let ext = fileType == .mp4 ? "mp4" : "mov"
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("dark-moody-\(UUID().uuidString).\(ext)")
        try? FileManager.default.removeItem(at: url)

        session.outputURL = url
        session.outputFileType = fileType
        session.videoComposition = composition
        session.shouldOptimizeForNetworkUse = true

        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            session.exportAsynchronously {
                continuation.resume()
            }
        }

        switch session.status {
        case .completed:
            return url
        case .cancelled:
            throw ExportFailure.failed("내보내기가 취소되었습니다.")
        default:
            throw ExportFailure.failed(session.error?.localizedDescription ?? "내보내지 못했습니다.")
        }
    }

    // MARK: - Helpers

    static func normalized(_ image: UIImage) -> UIImage {
        guard image.imageOrientation != .up else { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = image.scale
        format.opaque = true
        return UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }

    static func saveImageToLibrary(_ image: UIImage) async -> Bool {
        await withCheckedContinuation { continuation in
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
                guard status == .authorized || status == .limited else {
                    continuation.resume(returning: false)
                    return
                }
                PHPhotoLibrary.shared().performChanges({
                    PHAssetChangeRequest.creationRequestForAsset(from: image)
                }) { success, _ in
                    continuation.resume(returning: success)
                }
            }
        }
    }

    static func saveVideoToLibrary(_ url: URL) async -> Bool {
        await withCheckedContinuation { continuation in
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
                guard status == .authorized || status == .limited else {
                    continuation.resume(returning: false)
                    return
                }
                PHPhotoLibrary.shared().performChanges({
                    PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
                }) { success, _ in
                    if success {
                        try? FileManager.default.removeItem(at: url)
                    }
                    continuation.resume(returning: success)
                }
            }
        }
    }
}

enum ExportFailure: LocalizedError {
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .failed(let reason): return reason
        }
    }
}

/// Guards a continuation that a Photos callback might resume more than once.
private final class ResumeOnce {
    private var done = false
    private let lock = NSLock()

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}
