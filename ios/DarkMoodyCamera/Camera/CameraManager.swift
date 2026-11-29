import AVFoundation
import CoreImage
import Metal
import Photos
import UIKit

/// Owns the capture session, the filtered preview frames, silent still capture,
/// and filtered video recording.
final class CameraManager: NSObject, ObservableObject {

    // MARK: - Published UI state

    @Published private(set) var isRunning = false
    @Published private(set) var isRecording = false
    @Published private(set) var isBusy = false
    @Published private(set) var recordingSeconds: TimeInterval = 0
    /// 0...1 fill for the shutter ring, based on `maxRecordingSeconds`.
    @Published private(set) var recordingProgress: Double = 0
    @Published private(set) var cameraPosition: AVCaptureDevice.Position = .back
    @Published private(set) var frameSize: CGSize = .zero
    @Published private(set) var authorizationStatus: AVAuthorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)
    @Published var message: String?
    @Published var flashVisible = false
    /// Thumbnail of the shot that just landed in Photos, for the corner pop.
    @Published private(set) var lastSavedThumbnail: UIImage?
    @Published private(set) var saveCount = 0

    // MARK: - Capture

    let session = AVCaptureSession()
    let filterEngine = LUTFilterEngine.shared
    let ciContext: CIContext

    private let sessionQueue = DispatchQueue(label: "com.jdnfree.darkmoody.session")
    private let frameQueue = DispatchQueue(label: "com.jdnfree.darkmoody.frames", qos: .userInitiated)
    private let videoOutput = AVCaptureVideoDataOutput()
    private let audioOutput = AVCaptureAudioDataOutput()
    private var videoInput: AVCaptureDeviceInput?
    private var audioInput: AVCaptureDeviceInput?
    private var devicePosition: AVCaptureDevice.Position = .back

    private let colorSpace: CGColorSpace
    private let frameLock = NSLock()
    private var latestFrame: CVPixelBuffer?

    // MARK: - Settings (read from the frame queue)

    private let settingsLock = NSLock()
    private var storedPreset: Preset = Preset.fallback
    private var storedIntensity: CGFloat = 1
    private var storedBypass = false
    private var storedExposureBias: Float = 0

    var preset: Preset {
        get {
            settingsLock.lock()
            defer { settingsLock.unlock() }
            return storedPreset
        }
        set {
            settingsLock.lock()
            storedPreset = newValue
            settingsLock.unlock()
        }
    }

    var intensity: CGFloat {
        get {
            settingsLock.lock()
            defer { settingsLock.unlock() }
            return storedIntensity
        }
        set {
            settingsLock.lock()
            storedIntensity = max(0, min(1, newValue))
            settingsLock.unlock()
        }
    }

    var previewBypass: Bool {
        get {
            settingsLock.lock()
            defer { settingsLock.unlock() }
            return storedBypass
        }
        set {
            settingsLock.lock()
            storedBypass = newValue
            settingsLock.unlock()
        }
    }

    var exposureBias: Float {
        get {
            settingsLock.lock()
            defer { settingsLock.unlock() }
            return storedExposureBias
        }
        set {
            settingsLock.lock()
            storedExposureBias = newValue
            settingsLock.unlock()
            applyExposureBias()
        }
    }

    // MARK: - Recording (frame-queue confined)

    private let recorder = MovieRecorder()
    private var wantsRecording = false
    private var recordingStarted = false
    private var recordStartDate: Date?
    private var timer: Timer?
    private let maxRecordingSeconds: TimeInterval = 300

    // MARK: - Init

    override init() {
        // Pin the working space to sRGB: the cubes were reverse-engineered from 8-bit
        // sRGB stills, so grading and blending must happen in the same space to keep
        // the tones predictable and the intensity ramp linear.
        let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        colorSpace = space
        let options: [CIContextOption: Any] = [
            .cacheIntermediates: false,
            .workingColorSpace: space,
            .outputColorSpace: space
        ]
        if let device = MTLCreateSystemDefaultDevice() {
            ciContext = CIContext(mtlDevice: device, options: options)
        } else {
            ciContext = CIContext(options: options)
        }
        super.init()
        // Parse all four 33x33x33 cubes off the main thread at launch so the first
        // preset switch does not stall the preview.
        filterEngine.preload(Preset.all)
        observeSessionInterruptions()
    }

    // MARK: - Session lifecycle

    func start() {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        DispatchQueue.main.async { self.authorizationStatus = status }
        switch status {
        case .authorized:
            configureSession()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    self.authorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)
                    if granted {
                        self.configureSession()
                    } else {
                        self.message = "카메라 권한이 필요합니다. 설정에서 허용해 주세요."
                    }
                }
            }
        default:
            message = "카메라 권한이 필요합니다. 설정에서 허용해 주세요."
        }
    }

    func stop() {
        if isRecording {
            stopRecording()
        }
        sessionQueue.async {
            if self.session.isRunning {
                self.session.stopRunning()
            }
        }
        DispatchQueue.main.async { self.isRunning = false }
    }

    // MARK: - Interruptions

    /// A call, Control Center, or a PiP takeover stops the session without telling us.
    /// Recording cannot survive it, so finish the file and let the view show the pause.
    private func observeSessionInterruptions() {
        let center = NotificationCenter.default
        _ = center.addObserver(forName: .AVCaptureSessionWasInterrupted,
                               object: session,
                               queue: .main) { [weak self] _ in
            guard let self else { return }
            if self.isRecording {
                self.stopRecording()
            }
            self.isRunning = false
            self.message = "카메라가 잠시 중단되었습니다."
        }
        _ = center.addObserver(forName: .AVCaptureSessionInterruptionEnded,
                               object: session,
                               queue: .main) { [weak self] _ in
            guard let self else { return }
            self.sessionQueue.async {
                if !self.session.isRunning {
                    self.session.startRunning()
                }
                let running = self.session.isRunning
                DispatchQueue.main.async { self.isRunning = running }
            }
        }
    }

    private func configureSession() {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            guard !self.session.isRunning else { return }

            self.session.beginConfiguration()
            if self.session.canSetSessionPreset(.hd4K3840x2160) {
                self.session.sessionPreset = .hd4K3840x2160
            } else if self.session.canSetSessionPreset(.hd1920x1080) {
                self.session.sessionPreset = .hd1920x1080
            }

            if self.videoInput == nil,
               let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: self.devicePosition),
               let input = try? AVCaptureDeviceInput(device: device),
               self.session.canAddInput(input) {
                self.session.addInput(input)
                self.videoInput = input
            }

            if !self.session.outputs.contains(where: { $0 === self.videoOutput }) {
                self.videoOutput.videoSettings = [
                    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
                ]
                self.videoOutput.alwaysDiscardsLateVideoFrames = true
                self.videoOutput.setSampleBufferDelegate(self, queue: self.frameQueue)
                if self.session.canAddOutput(self.videoOutput) {
                    self.session.addOutput(self.videoOutput)
                }
            }

            self.session.commitConfiguration()
            self.configureConnections()
            self.session.startRunning()
            DispatchQueue.main.async { self.isRunning = true }
        }
    }

    func switchCamera() {
        guard !isRecording else {
            message = "녹화 중에는 카메라를 전환할 수 없습니다."
            return
        }
        sessionQueue.async { [weak self] in
            guard let self, let currentInput = self.videoInput else { return }
            let newPosition: AVCaptureDevice.Position = self.devicePosition == .back ? .front : .back
            guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: newPosition),
                  let input = try? AVCaptureDeviceInput(device: device) else { return }

            self.session.beginConfiguration()
            self.session.removeInput(currentInput)
            if self.session.canAddInput(input) {
                self.session.addInput(input)
                self.videoInput = input
                self.devicePosition = newPosition
            } else {
                self.session.addInput(currentInput)
            }
            self.session.commitConfiguration()
            self.configureConnections()
            self.applyExposureBias()
            DispatchQueue.main.async { self.cameraPosition = newPosition }
        }
    }

    private func configureConnections() {
        guard let connection = videoOutput.connection(with: .video) else { return }
        if #available(iOS 17.0, *) {
            if connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90
            }
        } else if connection.isVideoOrientationSupported {
            connection.videoOrientation = .portrait
        }
        if connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = (devicePosition == .front)
        }
    }

    private func addAudioInputIfNeeded() {
        sessionQueue.async { [weak self] in
            guard let self, self.audioInput == nil else { return }
            self.session.beginConfiguration()
            if let device = AVCaptureDevice.default(for: .audio),
               let input = try? AVCaptureDeviceInput(device: device),
               self.session.canAddInput(input) {
                self.session.addInput(input)
                self.audioInput = input
            }
            if !self.session.outputs.contains(where: { $0 === self.audioOutput }) {
                self.audioOutput.setSampleBufferDelegate(self, queue: self.frameQueue)
                if self.session.canAddOutput(self.audioOutput) {
                    self.session.addOutput(self.audioOutput)
                }
            }
            self.session.commitConfiguration()
            // Re-apply rotation/mirroring: committing a new input can rebuild the
            // video connection and drop the rotation set at start-up.
            self.configureConnections()
        }
    }

    // MARK: - Lens controls

    func focus(at unitPoint: CGPoint) {
        // unitPoint is in the (already rotated) preview buffer space, origin top-left.
        let mirrored = devicePosition == .front
        let devicePoint = CGPoint(x: mirrored ? 1 - unitPoint.y : unitPoint.y,
                                  y: 1 - unitPoint.x)
        sessionQueue.async { [weak self] in
            guard let self, let device = self.videoInput?.device else { return }
            let x = max(0, min(1, devicePoint.x))
            let y = max(0, min(1, devicePoint.y))
            do {
                try device.lockForConfiguration()
                if device.isFocusPointOfInterestSupported {
                    device.focusPointOfInterest = CGPoint(x: x, y: y)
                    device.focusMode = .autoFocus
                }
                if device.isExposurePointOfInterestSupported {
                    device.exposurePointOfInterest = CGPoint(x: x, y: y)
                    device.exposureMode = .continuousAutoExposure
                }
                device.unlockForConfiguration()
            } catch {
                return
            }
        }
    }

    private func applyExposureBias() {
        sessionQueue.async { [weak self] in
            guard let self, let device = self.videoInput?.device else { return }
            let bias = self.exposureBias
            do {
                try device.lockForConfiguration()
                let clamped = max(device.minExposureTargetBias, min(device.maxExposureTargetBias, bias))
                device.setExposureTargetBias(clamped, completionHandler: nil)
                device.unlockForConfiguration()
            } catch {
                return
            }
        }
    }

    // MARK: - Frames

    private func currentFrame() -> CIImage? {
        frameLock.lock()
        let buffer = latestFrame
        frameLock.unlock()
        guard let buffer else { return nil }
        return CIImage(cvPixelBuffer: buffer)
    }

    /// Latest frame with the current grade applied, for the Metal preview.
    func previewImage() -> CIImage? {
        guard let image = currentFrame() else { return nil }
        if previewBypass {
            return image
        }
        return filterEngine.apply(image, preset: preset, intensity: intensity)
    }

    // MARK: - Silent still capture

    func captureStill() {
        guard !isBusy else { return }
        DispatchQueue.main.async {
            self.isBusy = true
            self.flashVisible = true
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) {
            self.flashVisible = false
        }

        frameQueue.async { [weak self] in
            guard let self else { return }
            self.frameLock.lock()
            let buffer = self.latestFrame
            self.frameLock.unlock()

            guard let buffer else {
                DispatchQueue.main.async {
                    self.isBusy = false
                    self.message = "프레임을 아직 받지 못했습니다."
                }
                return
            }

            let source = CIImage(cvPixelBuffer: buffer)
            let graded = self.filterEngine.apply(source, preset: self.preset, intensity: self.intensity)
            guard let cgImage = self.ciContext.createCGImage(graded,
                                                             from: source.extent,
                                                             format: .RGBA8,
                                                             colorSpace: self.colorSpace) else {
                DispatchQueue.main.async {
                    self.isBusy = false
                    self.message = "사진을 만들지 못했습니다."
                }
                return
            }
            self.savePhoto(UIImage(cgImage: cgImage))
        }
    }

    // MARK: - Video recording

    func toggleRecording() {
        if isRecording {
            stopRecording()
        } else {
            startRecording()
        }
    }

    func startRecording() {
        guard isRunning else {
            message = "카메라가 아직 준비되지 않았습니다."
            return
        }
        if AVCaptureDevice.authorizationStatus(for: .audio) == .authorized {
            addAudioInputIfNeeded()
        } else if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                if granted { self.addAudioInputIfNeeded() }
            }
        }

        frameQueue.async { [weak self] in
            guard let self, !self.wantsRecording else { return }
            self.wantsRecording = true
            self.recordingStarted = false
            DispatchQueue.main.async {
                self.isRecording = true
                self.recordingSeconds = 0
                self.recordingProgress = 0
                self.beginTimer()
            }
        }
    }

    func stopRecording() {
        frameQueue.async { [weak self] in
            guard let self, self.wantsRecording else { return }
            self.wantsRecording = false
            let wasStarted = self.recordingStarted
            self.recordingStarted = false
            DispatchQueue.main.async {
                self.isRecording = false
                self.recordingProgress = 0
                self.endTimer()
            }
            guard wasStarted else { return }
            Task { [weak self] in
                guard let self else { return }
                do {
                    let url = try await self.recorder.finish()
                    self.saveVideo(at: url)
                } catch {
                    let text = (error as? LocalizedError)?.errorDescription ?? "영상을 저장하지 못했습니다."
                    DispatchQueue.main.async { self.message = text }
                }
            }
        }
    }

    private func beginTimer() {
        recordStartDate = Date()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            guard let self, let start = self.recordStartDate else { return }
            let elapsed = Date().timeIntervalSince(start)
            self.recordingSeconds = elapsed
            self.recordingProgress = max(0, min(1, elapsed / self.maxRecordingSeconds))
            if elapsed >= self.maxRecordingSeconds {
                self.stopRecording()
            }
        }
    }

    private func endTimer() {
        timer?.invalidate()
        timer = nil
        recordStartDate = nil
    }

    // MARK: - Photos

    private func savePhoto(_ image: UIImage) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async {
                    self.isBusy = false
                    self.message = "사진첩 저장 권한이 필요합니다."
                    Haptics.error()
                }
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }) { success, error in
                if success {
                    self.publishThumbnail(image)
                }
                DispatchQueue.main.async {
                    self.isBusy = false
                    self.message = success ? "사진첩에 저장했습니다." : (error?.localizedDescription ?? "저장하지 못했습니다.")
                    if !success { Haptics.error() }
                }
            }
        }
    }

    private func saveVideo(at url: URL) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async {
                    self.message = "사진첩 저장 권한이 필요합니다."
                    Haptics.error()
                }
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
            }) { success, error in
                if success {
                    // Grab the poster frame before the temp file goes away.
                    self.publishVideoThumbnail(at: url)
                }
                DispatchQueue.main.async {
                    self.message = success ? "영상을 사진첩에 저장했습니다." : (error?.localizedDescription ?? "저장하지 못했습니다.")
                    if success {
                        try? FileManager.default.removeItem(at: url)
                    } else {
                        Haptics.error()
                    }
                }
            }
        }
    }

    // MARK: - Thumbnail

    private func publishThumbnail(_ image: UIImage) {
        let thumb = image.scaledDown(maxDimension: 160)
        DispatchQueue.main.async {
            self.lastSavedThumbnail = thumb
            self.saveCount += 1
        }
    }

    private func publishVideoThumbnail(at url: URL) {
        let asset = AVURLAsset(url: url)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 320, height: 320)
        let time = CMTime(seconds: 0.1, preferredTimescale: 600)
        if let cgImage = try? generator.copyCGImage(at: time, actualTime: nil) {
            publishThumbnail(UIImage(cgImage: cgImage))
        }
    }
}

// MARK: - Capture output

extension CameraManager: AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {

    func captureOutput(_ output: AVCaptureOutput,
                       didOutput sampleBuffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        if output === videoOutput {
            handleVideo(sampleBuffer)
        } else if output === audioOutput {
            recorder.appendAudio(sampleBuffer)
        }
    }

    private func handleVideo(_ sampleBuffer: CMSampleBuffer) {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        frameLock.lock()
        latestFrame = pixelBuffer
        frameLock.unlock()

        let frameWidth = CVPixelBufferGetWidth(pixelBuffer)
        let frameHeight = CVPixelBufferGetHeight(pixelBuffer)
        if frameSize.width != CGFloat(frameWidth) || frameSize.height != CGFloat(frameHeight) {
            DispatchQueue.main.async {
                self.frameSize = CGSize(width: frameWidth, height: frameHeight)
            }
        }

        guard wantsRecording else { return }
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)

        if !recordingStarted {
            let width = CVPixelBufferGetWidth(pixelBuffer)
            let height = CVPixelBufferGetHeight(pixelBuffer)
            let longest = Double(max(width, height))
            let scale = min(1.0, 1920.0 / max(1.0, longest))
            let targetWidth = max(2, Int((Double(width) * scale).rounded()))
            let targetHeight = max(2, Int((Double(height) * scale).rounded()))
            do {
                try recorder.start(width: targetWidth, height: targetHeight, at: presentationTime)
                recordingStarted = true
            } catch {
                wantsRecording = false
                DispatchQueue.main.async {
                    self.isRecording = false
                    self.endTimer()
                    self.message = (error as? LocalizedError)?.errorDescription ?? "녹화를 시작하지 못했습니다."
                }
                return
            }
        }

        guard recordingStarted, let destination = recorder.nextBuffer() else { return }
        let targetWidth = CVPixelBufferGetWidth(destination)
        let targetHeight = CVPixelBufferGetHeight(destination)
        let source = CIImage(cvPixelBuffer: pixelBuffer)
        let graded = filterEngine.apply(source, preset: preset, intensity: intensity)
        let outputRect = CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight)

        if Int(source.extent.width.rounded()) != targetWidth || Int(source.extent.height.rounded()) != targetHeight {
            let scaleX = CGFloat(targetWidth) / source.extent.width
            let scaleY = CGFloat(targetHeight) / source.extent.height
            let scaled = graded.transformed(by: CGAffineTransform(scaleX: scaleX, y: scaleY))
            ciContext.render(scaled, to: destination, bounds: outputRect, colorSpace: colorSpace)
        } else {
            ciContext.render(graded, to: destination, bounds: outputRect, colorSpace: colorSpace)
        }
        recorder.append(destination, at: presentationTime)
    }
}
