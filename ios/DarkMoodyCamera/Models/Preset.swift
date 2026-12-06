import Foundation

/// One of the four grades that ship in the app bundle.
struct Preset: Identifiable, Hashable {
    let id: String
    let name: String
    let note: String

    var cubeResourceName: String { id }

    static let all: [Preset] = [
        Preset(id: "dark-moody", name: "Dark Moody", note: "레퍼런스 톤"),
        Preset(id: "rich-black", name: "Rich Black", note: "대비 깊게, 블루 무채색"),
        Preset(id: "warm-espresso", name: "Warm Espresso", note: "웜 브라운"),
        Preset(id: "film-matte", name: "Film Matte", note: "매트 필름")
    ]

    static let fallback = Preset.all[0]
}
