import SwiftUI

@main
struct DarkMoodyCameraApp: App {
    var body: some Scene {
        WindowGroup {
            CameraView()
                .ignoresSafeArea()
        }
    }
}
