import SwiftUI
import WebKit

/// The page, with the app's own screens over it when needed.
struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        ZStack {
            Color.white.ignoresSafeArea()
            WebViewContainer(webView: model.web.webView)
            if !model.firstPageShown { SplashView() }
            if let problem = model.pageError { OfflineView(problem: problem) }
            if model.isSigningIn { SigningInView() }
            if model.isLocked || model.isCovered { LockView() }
        }
        .sheet(isPresented: $model.showSettings) { SettingsView().environmentObject(model) }
        .sheet(isPresented: $model.showPushInvite) { PushInviteView().environmentObject(model) }
        .alert(model.message?.title ?? "", isPresented: Binding(get: { model.message != nil }, set: { if !$0 { model.message = nil } }), presenting: model.message) { _ in
            Button("OK", role: .cancel) {}
        } message: { message in
            Text(message.text)
        }
    }
}

struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

/// While the first page loads.
struct SplashView: View {
    var body: some View {
        ZStack {
            Color("LaunchBackground").ignoresSafeArea()
            VStack(spacing: 18) {
                Image("LaunchLogo").resizable().frame(width: 96, height: 96).accessibilityHidden(true)
                ProgressView().accessibilityLabel("Loading TubeDesk")
            }
        }
    }
}

struct SigningInView: View {
    var body: some View {
        ZStack {
            Color.black.opacity(0.25).ignoresSafeArea()
            ProgressView("Signing in…")
                .padding(24)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        }
    }
}

/// When the page cannot load: plainly why, and a way back.
struct OfflineView: View {
    @EnvironmentObject private var model: AppModel
    let problem: AppModel.PageProblem

    var body: some View {
        ZStack {
            Color.white.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 14) {
                Image(systemName: problem == .offline ? "wifi.slash" : "exclamationmark.icloud")
                    .font(.system(size: 40, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text(problem == .offline ? "TubeDesk needs a connection." : "TubeDesk could not be reached.")
                    .font(.title.bold())
                Text(problem == .offline
                     ? "Your channel's numbers come live from YouTube, so TubeDesk does not work offline. Connect to Wi-Fi or mobile data and it opens again by itself."
                     : "TubeDesk's servers did not answer just now. Try again in a minute.")
                    .foregroundStyle(.secondary)
                Button("Try again") { model.retry() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .padding(.top, 6)
            }
            .padding(28)
            .frame(maxWidth: 520, alignment: .leading)
        }
    }
}

/// Over everything while the Face ID lock is on (and in the app switcher, so no numbers show there).
struct LockView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        ZStack {
            Color("LaunchBackground").ignoresSafeArea()
            VStack(spacing: 18) {
                Image("LaunchLogo").resizable().frame(width: 84, height: 84).accessibilityHidden(true)
                Text("TubeDesk is locked").font(.title2.bold())
                if model.isLocked && !model.isCovered {
                    Button("Unlock with \(AppModel.biometryName)") { model.unlock() }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                }
            }
        }
        .accessibilityAddTraits(.isModal)
    }
}

/// Asked once after the first sign-in, before iOS asks.
struct PushInviteView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: "bell.badge")
                .font(.system(size: 36, weight: .semibold))
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            Text("Know when it's worth opening TubeDesk").font(.title2.bold())
            VStack(alignment: .leading, spacing: 10) {
                Label("Your weekly summary is ready", systemImage: "calendar")
                Label("A fix you made worked: more views than before", systemImage: "chart.line.uptrend.xyaxis")
            }
            .foregroundStyle(.secondary)
            Text("Two kinds of notice, nothing else. Turn them off any time in App settings.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Button {
                dismiss()
                model.askForPushPermission()
            } label: {
                Text("Turn on notifications").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            Button("Not now") { dismiss() }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
        }
        .padding(24)
        .presentationDetents([.medium, .large])
    }
}

/// App settings: notifications, the lock, the account and the small print.
struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Weekly summary and fix results", isOn: Binding(get: { model.pushEnabled && model.pushPermission != .denied }, set: { model.setPushEnabled($0) }))
                    if model.pushPermission == .denied {
                        Button("Allow notifications in iPhone Settings") { model.openSystemSettings() }
                    }
                } header: {
                    Text("Notifications")
                } footer: {
                    Text("A notice when your weekly summary is ready, and when a fix you made brought more views than before.")
                }

                Section {
                    Toggle("Lock with \(AppModel.biometryName)", isOn: Binding(get: { model.lockEnabled }, set: { model.setLockEnabled($0) }))
                } header: {
                    Text("Privacy")
                } footer: {
                    Text("TubeDesk asks for \(AppModel.biometryName) each time it opens, and hides your numbers in the app switcher.")
                }

                Section("Account") {
                    Button("Manage account and data") {
                        dismiss()
                        model.web.load(path: "/#/account")
                    }
                    Button("Sign out", role: .destructive) {
                        dismiss()
                        model.signOut()
                    }
                }

                Section("About") {
                    Button("Help") { model.openExternal(Config.helpURL) }
                    Button("Privacy Policy") { model.openExternal(Config.privacyURL) }
                    Button("Terms of Service") { model.openExternal(Config.termsURL) }
                    LabeledContent("Version", value: Config.appVersion)
                }
            }
            .navigationTitle("App settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }
}
