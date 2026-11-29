import AVFoundation
import CoreMedia
import Foundation

/// Writes filtered video frames and live audio into an MP4 with AVAssetWriter.
final class MovieRecorder {

    enum RecorderError: LocalizedError {
        case unavailable
        case noFrames
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .unavailable: return "녹화를 시작하지 못했습니다."
            case .noFrames: return "기록된 프레임이 없습니다."
            case .failed(let reason): return reason
            }
        }
    }

    private var writer: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var adaptor: AVAssetWriterInputPixelBufferAdaptor?
    private var audioInput: AVAssetWriterInput?
    private var outputURL: URL?
    private var framesWritten = 0
    private var sessionStart: CMTime?
    private let lock = NSLock()

    var isActive: Bool {
        lock.lock()
        defer { lock.unlock() }
        return writer != nil
    }

    // MARK: - Lifecycle

    func start(width: Int, height: Int, at time: CMTime) throws {
        let safeWidth = max(2, width - (width % 2))
        let safeHeight = max(2, height - (height % 2))
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("dark-moody-\(UUID().uuidString).mp4")

        let writer: AVAssetWriter
        do {
            writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        } catch {
            throw RecorderError.failed(error.localizedDescription)
        }

        let bitrate = max(8_000_000, safeWidth * safeHeight / 2)
        let videoSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: safeWidth,
            AVVideoHeightKey: safeHeight,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoMaxKeyFrameIntervalKey: 30
            ]
        ]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        input.expectsMediaDataInRealTime = true

        let bufferAttributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: safeWidth,
            kCVPixelBufferHeightKey as String: safeHeight,
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()
        ]
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input,
                                                           sourcePixelBufferAttributes: bufferAttributes)
        guard writer.canAdd(input) else { throw RecorderError.unavailable }
        writer.add(input)

        let audioSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVNumberOfChannelsKey: 1,
            AVSampleRateKey: 44_100,
            AVEncoderBitRateKey: 128_000
        ]
        let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
        audio.expectsMediaDataInRealTime = true
        let audioAdded = writer.canAdd(audio)
        if audioAdded {
            writer.add(audio)
        }

        guard writer.startWriting() else {
            throw RecorderError.failed(writer.error?.localizedDescription ?? "writer start failed")
        }
        writer.startSession(atSourceTime: time)

        lock.lock()
        self.writer = writer
        self.videoInput = input
        self.adaptor = adaptor
        self.audioInput = audioAdded ? audio : nil
        self.outputURL = url
        self.framesWritten = 0
        self.sessionStart = time
        lock.unlock()
    }

    // MARK: - Frames

    func nextBuffer() -> CVPixelBuffer? {
        lock.lock()
        let pool = adaptor?.pixelBufferPool
        lock.unlock()
        guard let pool else { return nil }
        var buffer: CVPixelBuffer?
        let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &buffer)
        guard status == kCVReturnSuccess else { return nil }
        return buffer
    }

    func append(_ buffer: CVPixelBuffer, at time: CMTime) {
        lock.lock()
        let writer = self.writer
        let adaptor = self.adaptor
        let input = self.videoInput
        let start = self.sessionStart
        lock.unlock()
        guard let writer, writer.status == .writing,
              let adaptor, let input, input.isReadyForMoreMediaData,
              time.isNumeric else { return }
        if let start, CMTimeCompare(time, start) < 0 { return }
        if adaptor.append(buffer, withPresentationTime: time) {
            lock.lock()
            framesWritten += 1
            lock.unlock()
        }
    }

    func appendAudio(_ sampleBuffer: CMSampleBuffer) {
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        lock.lock()
        let writer = self.writer
        let input = audioInput
        let start = sessionStart
        lock.unlock()
        guard let writer, writer.status == .writing, pts.isNumeric else { return }
        guard let start, CMTimeCompare(pts, start) >= 0 else { return }
        guard let input, input.isReadyForMoreMediaData else { return }
        input.append(sampleBuffer)
    }

    // MARK: - Finish

    func finish() async throws -> URL {
        lock.lock()
        guard let writer, let url = outputURL else {
            lock.unlock()
            throw RecorderError.unavailable
        }
        let frames = framesWritten
        let video = videoInput
        let audio = audioInput
        self.writer = nil
        self.videoInput = nil
        self.adaptor = nil
        self.audioInput = nil
        self.outputURL = nil
        self.sessionStart = nil
        lock.unlock()

        video?.markAsFinished()
        audio?.markAsFinished()

        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            writer.finishWriting {
                continuation.resume()
            }
        }

        if writer.status == .completed, frames > 0 {
            return url
        }
        try? FileManager.default.removeItem(at: url)
        if frames == 0 {
            throw RecorderError.noFrames
        }
        throw RecorderError.failed(writer.error?.localizedDescription ?? "unknown error")
    }

    func cancel() {
        lock.lock()
        let writer = self.writer
        let url = self.outputURL
        self.writer = nil
        self.videoInput = nil
        self.adaptor = nil
        self.audioInput = nil
        self.outputURL = nil
        self.sessionStart = nil
        lock.unlock()
        writer?.cancelWriting()
        if let url {
            try? FileManager.default.removeItem(at: url)
        }
    }
}
