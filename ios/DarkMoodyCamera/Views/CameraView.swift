import SwiftUI
import UIKit

struct CameraView: View {
    enum CaptureMode { case photo, video }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    @StateObject private var camera = CameraManager()
    @State private var mode: CaptureMode = .photo
    @State private var presetIndex = 0
    @State private var intensity: Double = 1
    @State private var exposure: Double = 0
    @State private var showLibrary = false
    @State private var compareActive = false
    @State private var focusRing: CGPoint?
    @State private var focusRingScale: CGFloat = 1
    @State private var focusRingOpacity: Double = 1
    @State private var focusToken = 0
    @State private var recentThumbnail: UIImage?
    @State private var thumbnailVisible = false
    @State private var switchOpacity: Double = 1
    @Namespace private var presetNS

    private var selectedPreset: Preset {
        Preset.all[min(max(presetIndex, 0), Preset.all.count - 1)]
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()

            viewfinder

            if !camera.isRunning, !camera.isRecording, camera.authorizationStatus == .authorized {
                BreathingDots()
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
        .overlay(alignment: .bottom) { messageBanner }
        .task(id: camera.message) {
            guard camera.message != nil else { return }
            try? await Task.sleep(nanoseconds: 2_600_000_000)
            camera.message = nil
        }
        .onAppear {
            Haptics.prepare()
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
            if value <= 0.0001 || value >= 0.9999 {
                Haptics.softTap()
            }
        }
        .onChange(of: exposure) { value in
            camera.exposureBias = Float(value)
        }
        .onChange(of: camera.cameraPosition) { _ in
            // Crossfade the preview: the raw frames cut over hard on a lens switch.
            guard !reduceMotion else { return }
            switchOpacity = 0.3
            withAnimation(.easeOut(duration: 0.16)) {
                switchOpacity = 1
            }
        }
        .onChange(of: camera.saveCount) { _ in
            guard let thumb = camera.lastSavedThumbnail else { return }
            recentThumbnail = thumb
            Haptics.success()
            withAnimation(.spring(response: 0.34, dampingFraction: 0.62)) {
                thumbnailVisible = true
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.8) {
                withAnimation(.easeInOut(duration: 0.35)) {
                    thumbnailVisible = false
                }
            }
        }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .active:
                camera.start()
            case .background:
                camera.stop()
            default:
                break
            }
        }
        .sheet(isPresented: $showLibrary) {
            LibraryView()
        }
        .tint(.white)
    }

    // MARK: - Viewfinder

    private var viewfinder: some View {
        GeometryReader { proxy in
            ZStack {
                MetalPreviewView(camera: camera)
                    .opacity(switchOpacity)
                    .onLongPressGesture(minimumDuration: 0.18, maximumDistance: 40, pressing: { pressing in
                        setCompare(pressing)
                    }, perform: {})
                    .simultaneousGesture(
                        SpatialTapGesture().onEnded { value in
                            handleTap(at: value.location, in: proxy.size)
                        }
                    )
                    .simultaneousGesture(presetSwipe)

                if let focusRing {
                    Circle()
                        .stroke(Color.white.opacity(0.85), lineWidth: 1)
                        .frame(width: 64, height: 64)
                        .scaleEffect(focusRingScale)
                        .opacity(focusRingOpacity)
                        .position(focusRing)
                        .allowsHitTesting(false)
                }

                // A thin edge line instead of a full-screen white flash.
                Rectangle()
                    .strokeBorder(Color.white.opacity(0.9), lineWidth: 2)
                    .opacity(camera.flashVisible ? 1 : 0)
                    .animation(.easeOut(duration: 0.18), value: camera.flashVisible)
                    .allowsHitTesting(false)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .ignoresSafeArea()
    }

    // MARK: - Overlays

    private var messageBanner: some View {
        Group {
            if let message = camera.message {
                Text(message)
                    .font(.system(size: 12))
                    .foregroundColor(Theme.foreground)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().stroke(Theme.line, lineWidth: 1))
                    .padding(.horizontal, 24)
                    .padding(.bottom, 340)
                    .onTapGesture { camera.message = nil }
                    .accessibilityAddTraits(.isStaticText)
            }
        }
    }

    private var permissionOverlay: some View {
        VStack(spacing: 14) {
            Image(systemName: "camera.fill")
                .font(.system(size: 22, weight: .light))
                .foregroundColor(Theme.labelDim)
            Text("카메라 권한이 필요합니다")
                .font(.system(size: 14, weight: .medium))
                .foregroundColor(Theme.foreground)
            Text("설정에서 카메라 접근을 허용하면 미리보기가 나타납니다.")
                .font(.system(size: 12))
                .foregroundColor(Theme.dim)
                .multilineTextAlignment(.center)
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
        .padding(.horizontal, 28)
        .padding(.vertical, 24)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Theme.line, lineWidth: 0.5)
        )
        .padding(.horizontal, 40)
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack {
            Text("원본")
                .font(Theme.label)
                .foregroundColor(compareActive ? Theme.foreground : Theme.labelDim)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { _ in setCompare(true) }
                        .onEnded { _ in setCompare(false) }
                )
                .accessibilityLabel("원본과 비교")
                .accessibilityAddTraits(.isButton)

            Spacer()

            Text("DARK MOODY")
                .font(.system(size: 10, weight: .medium))
                .tracking(2.8)
                .foregroundColor(Color.white.opacity(0.72))

            Spacer()

            Text(camera.isRunning ? selectedPreset.name.uppercased() : "")
                .font(.system(size: 10, weight: .medium))
                .tracking(1.6)
                .foregroundColor(Theme.labelDim)
                .frame(minWidth: 44, alignment: .trailing)
                .contentTransition(.opacity)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
    }

    // MARK: - Bottom panel

    private var bottomPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 16) {
                modeButton("사진", mode: .photo)
                modeButton("영상", mode: .video)
                Spacer()
                Text(sourceLabel)
                    .font(.system(size: 10))
                    .tracking(0.6)
                    .foregroundColor(Theme.labelDim)
            }

            GlassPanel {
                VStack(alignment: .leading, spacing: 12) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 20) {
                            ForEach(Array(Preset.all.enumerated()), id: \.element.id) { index, preset in
                                PresetChip(preset: preset,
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
                                  display: "\(Int((intensity * 100).rounded()))")

                    MinimalSlider(title: "노출",
                                  value: $exposure,
                                  range: -2...2,
                                  display: String(format: "%+.1f", exposure))
                }
            }

            HStack(spacing: 8) {
                libraryButton
                shutterColumn
                    .frame(width: 76)
                switchButton
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 76)
        .padding(.bottom, 8)
        .background(
            LinearGradient(colors: [Theme.background.opacity(0), Theme.background.opacity(0.94), Theme.background],
                           startPoint: .top,
                           endPoint: .bottom)
        )
    }

    private func modeButton(_ title: String, mode target: CaptureMode) -> some View {
        Button {
            guard !camera.isRecording, mode != target else { return }
            Haptics.select()
            withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.28, dampingFraction: 0.85)) {
                mode = target
            }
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
        .disabled(camera.isRecording)
        .accessibilityLabel(target == .photo ? "사진 모드" : "영상 모드")
        .accessibilityAddTraits(mode == target ? .isSelected : [])
    }

    /// The library slot doubles as the saved-shot pop, the way the Camera app does it.
    private var libraryButton: some View {
        Button {
            Haptics.lightTap()
            showLibrary = true
        } label: {
            ZStack(alignment: .leading) {
                Text("라이브러리")
                    .font(Theme.label)
                    .tracking(0.6)
                    .foregroundColor(Theme.dim)
                    .opacity(thumbnailVisible ? 0 : 1)

                if let thumb = recentThumbnail {
                    Image(uiImage: thumb)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: 40, height: 40)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(Color.white.opacity(0.35), lineWidth: 0.5)
                        )
                        .scaleEffect(thumbnailVisible ? 1 : 0.55)
                        .opacity(thumbnailVisible ? 1 : 0)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(.spring(response: 0.34, dampingFraction: 0.62), value: thumbnailVisible)
        .accessibilityLabel(thumbnailVisible ? "방금 저장한 사진, 라이브러리 열기" : "라이브러리 열기")
    }

    private var shutterColumn: some View {
        VStack(spacing: 6) {
            Button {
                onShutter()
            } label: {
                shutterFace
            }
            .buttonStyle(SpringPressStyle())
            .disabled(!camera.isRunning && !camera.isRecording)
            .opacity(camera.isRunning || camera.isRecording ? 1 : 0.4)
            .accessibilityLabel(shutterAccessibilityLabel)

            Text(camera.isRecording ? timecode(camera.recordingSeconds) : "0:00")
                .font(.system(size: 11, weight: .regular).monospacedDigit())
                .foregroundColor(camera.isRecording ? Theme.foreground : .clear)
                .accessibilityHidden(!camera.isRecording)
        }
    }

    private var shutterFace: some View {
        ZStack {
            // Recording progress ring, drawn just outside the shutter ring.
            Circle()
                .stroke(Color.white.opacity(0.16), lineWidth: 2)
                .frame(width: 70, height: 70)
                .opacity(camera.isRecording ? 1 : 0)

            Circle()
                .trim(from: 0, to: camera.isRecording ? max(0.004, min(1, camera.recordingProgress)) : 0.004)
                .stroke(ringColor, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .frame(width: 70, height: 70)
                .rotationEffect(.degrees(-90))
                .opacity(camera.isRecording ? 1 : 0)
                .animation(.linear(duration: 0.5), value: camera.recordingProgress)

            Circle()
                .stroke(Color.white.opacity(0.85), lineWidth: 1.5)
                .frame(width: 66, height: 66)

            if camera.isRecording {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(Theme.record)
                    .frame(width: 26, height: 26)
            } else {
                Circle()
                    .fill(mode == .video ? Theme.record : Color.white)
                    .frame(width: 54, height: 54)
                    .overlay(
                        // The shutter glows instead of flashing the whole screen.
                        Circle()
                            .fill(Color.white.opacity(camera.flashVisible ? 0.9 : 0))
                    )
            }
        }
        .frame(width: 70, height: 70)
        .contentShape(Circle())
        .animation(.spring(response: 0.28, dampingFraction: 0.8), value: camera.isRecording)
        .animation(.easeOut(duration: 0.18), value: camera.flashVisible)
    }

    private var switchButton: some View {
        Button {
            guard camera.isRunning, !camera.isRecording else { return }
            Haptics.lightTap()
            camera.switchCamera()
        } label: {
            Text("전환")
                .font(Theme.label)
                .tracking(0.6)
                .foregroundColor(camera.isRunning && !camera.isRecording ? Theme.dim : Theme.dim.opacity(0.35))
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .trailing)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!camera.isRunning || camera.isRecording)
        .accessibilityLabel("카메라 전환")
    }

    // MARK: - Derived text

    private var ringColor: Color {
        camera.recordingProgress >= 0.9 ? Theme.record : Color.white.opacity(0.9)
    }

    private var shutterAccessibilityLabel: String {
        if camera.isRecording { return "녹화 중지" }
        return mode == .photo ? "사진 촬영" : "녹화 시작"
    }

    private var sourceLabel: String {
        switch mode {
        case .photo:
            return camera.isRecording ? "녹화" : "사진"
        case .video:
            return camera.isRecording ? "녹화 중" : "영상"
        }
    }

    private var presetSwipe: some Gesture {
        DragGesture(minimumDistance: 24)
            .onEnded { value in
                let dx = value.translation.width
                let dy = value.translation.height
                guard abs(dx) > 44, abs(dx) > abs(dy) * 1.3 else { return }
                selectPreset(presetIndex + (dx < 0 ? 1 : -1))
            }
    }

    // MARK: - Actions

    private func selectPreset(_ index: Int) {
        let clamped = min(max(index, 0), Preset.all.count - 1)
        guard clamped != presetIndex else { return }
        Haptics.select()
        if reduceMotion {
            presetIndex = clamped
        } else {
            withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
                presetIndex = clamped
            }
        }
    }

    private func setCompare(_ active: Bool) {
        compareActive = active
        camera.previewBypass = active
    }

    private func handleTap(at location: CGPoint, in size: CGSize) {
        guard camera.isRunning else { return }
        camera.focus(at: previewUnitPoint(location: location, size: size))
        Haptics.lightTap()

        focusToken += 1
        let token = focusToken
        focusRing = location
        focusRingOpacity = 1
        focusRingScale = reduceMotion ? 1 : 1.25
        if !reduceMotion {
            withAnimation(.easeOut(duration: 0.18)) {
                focusRingScale = 1
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) {
            guard focusToken == token else { return }
            withAnimation(.easeOut(duration: 0.28)) {
                focusRingOpacity = 0
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.85) {
            guard focusToken == token else { return }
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
            Haptics.rigidTap()
            camera.captureStill()
        case .video:
            if camera.isRecording {
                Haptics.lightTap()
            } else {
                Haptics.rigidTap()
            }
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
