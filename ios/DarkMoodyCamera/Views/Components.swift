import SwiftUI

enum Theme {
    static let background = Color(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 13.0 / 255.0)
    static let panel = Color(red: 16.0 / 255.0, green: 16.0 / 255.0, blue: 19.0 / 255.0)
    static let foreground = Color(red: 242.0 / 255.0, green: 242.0 / 255.0, blue: 243.0 / 255.0)
    static let dim = Color(red: 134.0 / 255.0, green: 134.0 / 255.0, blue: 140.0 / 255.0)
    static let line = Color.white.opacity(0.10)
    static let record = Color(red: 229.0 / 255.0, green: 72.0 / 255.0, blue: 77.0 / 255.0)

    static let label = Font.system(size: 11, weight: .medium)
    static let chip = Font.system(size: 12, weight: .regular)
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

/// Preset chip with the thin active underline.
struct PresetChip: View {
    let preset: Preset
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Text(preset.name)
                    .font(Theme.chip)
                    .foregroundColor(isSelected ? Theme.foreground : Theme.dim)
                Rectangle()
                    .fill(isSelected ? Color.white.opacity(0.75) : Color.clear)
                    .frame(height: 1)
            }
            .fixedSize()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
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
                .foregroundColor(Theme.dim)
                .frame(width: 28, alignment: .leading)
            Slider(value: $value, in: range, onEditingChanged: { editing in
                onEditingChanged?(editing)
            })
            .tint(Color.white.opacity(0.85))
            Text(display)
                .font(Theme.label)
                .monospacedDigit()
                .foregroundColor(Theme.dim)
                .frame(width: 34, alignment: .trailing)
        }
        .frame(height: 22)
    }
}
