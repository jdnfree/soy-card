import SwiftUI
import UIKit

enum Theme {
    static let background = Color(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 13.0 / 255.0)
    static let panel = Color(red: 16.0 / 255.0, green: 16.0 / 255.0, blue: 19.0 / 255.0)
    static let foreground = Color(red: 242.0 / 255.0, green: 242.0 / 255.0, blue: 243.0 / 255.0)
    static let dim = Color(red: 134.0 / 255.0, green: 134.0 / 255.0, blue: 140.0 / 255.0)
    /// Lighter grey for 10-11pt labels: #A0A0A6 keeps small text above 4.5:1 on the
    /// near-black background, where `dim` is only comfortable at body sizes.
    static let labelDim = Color(red: 160.0 / 255.0, green: 160.0 / 255.0, blue: 166.0 / 255.0)
    static let line = Color.white.opacity(0.10)
    static let record = Color(red: 229.0 / 255.0, green: 72.0 / 255.0, blue: 77.0 / 255.0)

    static let label = Font.system(size: 11, weight: .medium)
    static let chip = Font.system(size: 12, weight: .regular)
}

/// Small tactile responses, so every control lands on more than the eye.
enum Haptics {
    private static let rigidGenerator = UIImpactFeedbackGenerator(style: .rigid)
    private static let lightGenerator = UIImpactFeedbackGenerator(style: .light)
    private static let softGenerator = UIImpactFeedbackGenerator(style: .soft)
    private static let selectionGenerator = UISelectionFeedbackGenerator()
    private static let notificationGenerator = UINotificationFeedbackGenerator()

    /// Wakes the taptic engine before a known interaction (shutter, preset swipe).
    static func prepare() {
        rigidGenerator.prepare()
        lightGenerator.prepare()
        softGenerator.prepare()
        selectionGenerator.prepare()
    }

    static func rigidTap() { rigidGenerator.impactOccurred() }
    static func lightTap() { lightGenerator.impactOccurred() }
    static func softTap() { softGenerator.impactOccurred() }
    static func select() { selectionGenerator.selectionChanged() }
    static func success() { notificationGenerator.notificationOccurred(.success) }
    static func error() { notificationGenerator.notificationOccurred(.error) }
}

/// Press-spring used by round controls: the label dips to 92% and settles back.
struct SpringPressStyle: ButtonStyle {
    var pressedScale: CGFloat = 0.92
    var response: Double = 0.25
    var damping: Double = 0.6

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? pressedScale : 1)
            .animation(.spring(response: response, dampingFraction: damping), value: configuration.isPressed)
    }
}

/// The dark-glass card the camera and library controls sit on.
struct GlassPanel<Content: View>: View {
    let cornerRadius: CGFloat
    let content: Content

    init(cornerRadius: CGFloat = 18, @ViewBuilder content: () -> Content) {
        self.cornerRadius = cornerRadius
        self.content = content()
    }

    var body: some View {
        content
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .stroke(Theme.line, lineWidth: 0.5)
            )
    }
}

/// Three slowly breathing dots shown while the capture session warms up.
struct BreathingDots: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var animating = false

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .fill(Color.white.opacity(0.8))
                    .frame(width: 4, height: 4)
                    .opacity(animating ? 1 : 0.22)
                    .animation(reduceMotion
                               ? nil
                               : .easeInOut(duration: 0.75)
                                    .repeatForever(autoreverses: true)
                                    .delay(Double(index) * 0.18),
                               value: animating)
            }
        }
        .onAppear { animating = true }
        .accessibilityHidden(true)
    }
}

/// Text button used in the top and bottom bars.
struct BarButton: View {
    let title: String
    var highlighted: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(Theme.label)
                .tracking(0.4)
                .foregroundColor(highlighted ? Theme.foreground : Theme.dim)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Preset chip whose thin underline slides between chips with `matchedGeometryEffect`.
struct PresetChip: View {
    let preset: Preset
    let isSelected: Bool
    let namespace: Namespace.ID
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(preset.name)
                .font(Theme.chip)
                .foregroundColor(isSelected ? Theme.foreground : Theme.dim)
                .lineLimit(1)
                .minimumScaleFactor(0.9)
                .padding(.bottom, 6)
                .overlay(alignment: .bottom) {
                    if isSelected {
                        Rectangle()
                            .fill(Color.white.opacity(0.75))
                            .frame(height: 1)
                            .matchedGeometryEffect(id: "presetUnderline", in: namespace)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(preset.name)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// Thin white slider used for LUT strength and exposure.
struct MinimalSlider: View {
    let title: String
    @Binding var value: Double
    let range: ClosedRange<Double>
    let display: String
    var onEditingChanged: ((Bool) -> Void)? = nil

    var body: some View {
        HStack(spacing: 12) {
            Text(title)
                .font(Theme.label)
                .foregroundColor(Theme.labelDim)
                .frame(width: 28, alignment: .leading)
            Slider(value: $value, in: range, onEditingChanged: { editing in
                onEditingChanged?(editing)
            })
            .tint(Color.white.opacity(0.85))
            Text(display)
                .font(Theme.label)
                .monospacedDigit()
                .foregroundColor(Theme.labelDim)
                .frame(width: 34, alignment: .trailing)
        }
        .frame(height: 22)
    }
}

extension UIImage {
    /// Downscales to `maxDimension` on the long edge, for thumbnails only.
    func scaledDown(maxDimension: CGFloat) -> UIImage {
        let longest = max(size.width, size.height)
        guard longest > maxDimension, longest > 0 else { return self }
        let factor = maxDimension / longest
        let target = CGSize(width: max(1, (size.width * factor).rounded()),
                            height: max(1, (size.height * factor).rounded()))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            draw(in: CGRect(origin: .zero, size: target))
        }
    }
}
