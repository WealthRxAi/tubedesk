import SwiftUI

@main
struct TubeDeskApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.light) // TubeDesk's pages are light; the app matches them
                .onAppear { model.start() }
        }
        .onChange(of: scenePhase) { phase in model.scenePhaseChanged(phase) }
    }
}
