import SwiftUI
import UIKit

struct CameraView: View {
    enum CaptureMode { case photo, video }

    @StateObject private var camera = CameraManager()
    @State private var mode: CaptureMode = .photo
    @State private var presetIndex = 0
    @State private var intensity: Double = 1
    @State private var exposure: Double = 0
    @State private var showLibrary = false
    @State private var showInfo = false
    @State private var compareActive = false
    @State private var focusRing: CGPoint?

    private var selectedPreset: Preset {
        Preset.all[min(max(presetIndex, 0), Preset.all.count - 1)]
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()

            GeometryReader { proxy in
                ZStack {
                    MetalPreviewView(camera: camera)
                        .onLongPressGesture(minimumDuration: 0.18, maximumDistance: 40, pressing: { pressing in
                            setCompare(pressing)
                        }, perform: {})
                        .simultaneousGesture(
                            SpatialTapGesture().onEnded { value in
                                handleTap(at: value.location, in: proxy.size)
                            }
                        )

                    if let focusRing {
                        Circle()
                            .stroke(Color.white.opacity(0.85), lineWidth: 1)
                            .frame(width: 64, height: 64)
                            .position(focusRing)
                            .allowsHitTesting(false)
                    }
                }
                .frame(width: proxy.size.width, height: proxy.size.height)
            }
            .ignoresSafeArea()

            if camera.flashVisible {
                Color.white.ignoresSafeArea().opacity(0.85).allowsHitTesting(false)
            }

            VStack(spacing: 0) {
                topBar
                Spacer(minLength: 0)
                bottomPanel
            }

            if camera.authorizationStatus == .denied || camera.authorizationStatus == .restricted {
                permissionOverlay
            }
        }
        .statusBarHidden(true)
        .preferredColorScheme(.dark)
        .overlay(alignment: .top) { recordingBadge }
        .overlay(alignment: .bottom) { messageBanner }
        .task(id: camera.message) {
            guard camera.message != nil else { return }
            try? await Task.sleep(nanoseconds: 2_600_000_000)
            camera.message = nil
        }
        .onAppear {
            camera.preset = selectedPreset
            camera.intensity = CGFloat(intensity)
            camera.start()
        }
        .onDisappear {
            camera.previewBypass = false
            camera.stop()
        }
        .onChange(of: presetIndex) { value in
            let index = min(max(value, 0), Preset.all.count - 1)
            camera.preset = Preset.all[index]
        }
        .onChange(of: intensity) { value in
            camera.intensity = CGFloat(value)
        }
        .onChange(of: exposure) { value in
            camera.exposureBias = Float(value)
        }
        .sheet(isPresented: $showLibrary) {
            LibraryView()
        }
        .sheet(isPresented: $showInfo) {
            infoSheet
        }
        .tint(.white)
    }

    // MARK: - Overlays

    private var recordingBadge: some View {
        Group {
            if camera.isRecording {
                HStack(spacing: 8) {
                    Circle()
                        .fill(Theme.record)
                        .frame(width: 6, height: 6)
                    Text(timecode(camera.recordingSeconds))
                        .font(.system(size: 12, weight: .regular).monospacedDigit())
                        .foregroundColor(Theme.foreground)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Capsule().fill(Color.black.opacity(0.55)))
                .padding(.top, 56)
            }
        }
    }

    private var messageBanner: some View {
        Group {
            if let message = camera.message {
                Text(message)
                    .font(.system(size: 12))
                    .foregroundColor(Theme.foreground)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Capsule().fill(Color(white: 0.08).opacity(0.94)))
                    .overlay(Capsule().stroke(Theme.line, lineWidth: 1))
                    .padding(.horizontal, 24)
                    .padding(.bottom, 236)
                    .onTapGesture { camera.message = nil }
            }
        }
    }

    private var permissionOverlay: some View {
        VStack(spacing: 12) {
            Text("카메라 권한이 필요합니다")
                .font(.system(size: 14, weight: .medium))
                .foregroundColor(Theme.foreground)
            Text("설정에서 카메라 접근을 허용하면 미리보기가 나타납니다.")
                .font(.system(size: 12))
                .foregroundColor(Theme.dim)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 40)
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            } label: {
                Text("설정 열기")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(Theme.foreground)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .overlay(Capsule().stroke(Theme.line, lineWidth: 1))
            }
            .buttonStyle(.plain)
        }
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack {
            Text("원본")
                .font(Theme.label)
                .foregroundColor(compareActive ? Theme.foreground : Theme.dim)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { _ in setCompare(true) }
                        .onEnded { _ in setCompare(false) }
                )

            Spacer()

            Text("DARK MOODY")
                .font(.system(size: 10, weight: .medium))
                .tracking(2.8)
                .foregroundColor(Color.white.opacity(0.72))

            Spacer()

            Button {
                showInfo = true
            } label: {
                Text("정보")
                    .font(Theme.label)
                    .foregroundColor(Theme.dim)
                    .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
    }

    // MARK: - Bottom panel

    private var bottomPanel: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                modeButton("사진", mode: .photo)
                modeButton("영상", mode: .video)
                Spacer()
                Text(sourceLabel)
                    .font(.system(size: 10))
                    .tracking(0.6)
                    .foregroundColor(Color.white.opacity(0.38))
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 20) {
                    ForEach(Array(Preset.all.enumerated()), id: \.element.id) { index, preset in
                        PresetChip(preset: preset, isSelected: index == presetIndex) {
                            presetIndex = index
                        }
                    }
                }
                .padding(.trailing, 16)
            }

            MinimalSlider(title: "강도",
                          value: $intensity,
                          range: 0...1,
                          display: "\(Int((intensity * 100).rounded()))")

            MinimalSlider(title: "노출",
                          value: $exposure,
                          range: -2...2,
                          display: String(format: "%+.1f", exposure))

            HStack(spacing: 8) {
                Button {
                    showLibrary = true
                } label: {
                    Text("라이브러리")
                        .font(Theme.label)
                        .tracking(0.6)
                        .foregroundColor(Theme.dim)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                shutterButton
                    .frame(width: 76)

                Button {
                    camera.switchCamera()
                } label: {
                    Text("전환")
                        .font(Theme.label)
                        .tracking(0.6)
                        .foregroundColor(camera.isRunning ? Theme.dim : Theme.dim.opacity(0.35))
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .trailing)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!camera.isRunning)
            }
            .padding(.top, 4)
        }
        .padding(.horizontal, 16)
        .padding(.top, 40)
        .padding(.bottom, 8)
        .background(
            LinearGradient(colors: [Theme.background.opacity(0), Theme.background.opacity(0.94), Theme.background],
                           startPoint: .top,
                           endPoint: .bottom)
        )
    }

    private func modeButton(_ title: String, mode target: CaptureMode) -> some View {
        Button {
            guard !camera.isRecording else { return }
            mode = target
        } label: {
            VStack(spacing: 6) {
                Text(title)
                    .font(.system(size: 11, weight: .medium))
                    .tracking(1.4)
                    .foregroundColor(mode == target ? Theme.foreground : Theme.dim)
                Rectangle()
                    .fill(mode == target ? Color.white.opacity(0.8) : Color.clear)
                    .frame(height: 1)
            }
            .fixedSize()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var shutterButton: some View {
        Button {
            onShutter()
        } label: {
            ZStack {
                Circle()
                    .stroke(Color.white.opacity(0.85), lineWidth: 1.5)
                    .frame(width: 66, height: 66)
                if camera.isRecording {
                    RoundedRectangle(cornerRadius: 5)
                        .fill(Theme.record)
                        .frame(width: 26, height: 26)
                } else {
                    Circle()
                        .fill(mode == .video ? Theme.record : Color.white)
                        .frame(width: 54, height: 54)
                }
            }
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!camera.isRunning && !camera.isRecording)
        .opacity(camera.isRunning || camera.isRecording ? 1 : 0.4)
    }

    private var sourceLabel: String {
        switch mode {
        case .photo:
            return camera.isRecording ? "녹화" : "사진"
        case .video:
            return camera.isRecording ? "녹화 중" : "영상"
        }
    }

    private var infoSheet: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("DARK MOODY")
                .font(.system(size: 12, weight: .medium))
                .tracking(2.4)
                .foregroundColor(Theme.foreground)
            Text("editalacademy.com의 Dark Moody 프리셋을 역설계한 33x33x33 3D LUT입니다. 원본 대비 픽셀 오차 1.1%.")
                .font(.system(size: 12.5))
                .foregroundColor(Theme.dim)
            Text("사진은 셔터음 없이 프레임에서 바로 저장하고, 영상은 필터를 입힌 채로 기록합니다.")
                .font(.system(size: 12.5))
                .foregroundColor(Theme.dim)
            Spacer(minLength: 0)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.background.ignoresSafeArea())
        .presentationDetents([.height(260)])
    }

    // MARK: - Actions

    private func setCompare(_ active: Bool) {
        compareActive = active
        camera.previewBypass = active
    }

    private func handleTap(at location: CGPoint, in size: CGSize) {
        guard camera.isRunning else { return }
        camera.focus(at: previewUnitPoint(location: location, size: size))
        focusRing = location
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
            focusRing = nil
        }
    }

    /// Maps a tap in the aspect-filled preview back onto the full camera frame.
    private func previewUnitPoint(location: CGPoint, size: CGSize) -> CGPoint {
        let frame = camera.frameSize
        guard frame.width > 0, frame.height > 0, size.width > 0, size.height > 0 else {
            return CGPoint(x: 0.5, y: 0.5)
        }
        let scale = max(size.width / frame.width, size.height / frame.height)
        let scaledWidth = frame.width * scale
        let scaledHeight = frame.height * scale
        let offsetX = (size.width - scaledWidth) / 2
        let offsetY = (size.height - scaledHeight) / 2
        let x = (location.x - offsetX) / scaledWidth
        let y = (location.y - offsetY) / scaledHeight
        return CGPoint(x: min(max(x, 0), 1), y: min(max(y, 0), 1))
    }

    private func onShutter() {
        switch mode {
        case .photo:
            camera.captureStill()
        case .video:
            camera.toggleRecording()
        }
    }

    private func timecode(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds))
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}

#if DEBUG
struct CameraView_Previews: PreviewProvider {
    static var previews: some View {
        CameraView()
    }
}
#endif
