import LocalAuthentication
import Network
import SafariServices
import SwiftUI
import UIKit
import UserNotifications
import WebKit

/// The app's state: the web view, sign-in, notifications, the Face ID lock and the screens shown over the page.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    struct Message: Identifiable { let id = UUID(); let title: String; let text: String }

    // shown over the page
    @Published var pageError: PageProblem?
    @Published var firstPageShown = false
    @Published var isSigningIn = false
    @Published var showSettings = false
    @Published var showPushInvite = false
    @Published var message: Message?
    // the lock
    @Published var isLocked: Bool
    @Published var isCovered = false
    // settings, kept on this phone
    @Published private(set) var lockEnabled: Bool
    @Published private(set) var pushEnabled: Bool
    @Published private(set) var pushPermission: UNAuthorizationStatus = .notDetermined

    enum PageProblem { case offline, unavailable }

    let web = WebController()
    private let signInController = SignInController()
    private let network = NWPathMonitor()
    private var isOnline = true
    private var pushToken: String?
    private var unlocking = false
    private var pendingPath: String?
    private var started = false

    private enum Keys {
        static let lock = "lockWithFaceID"
        static let push = "notificationsOn"
        static let pushAsked = "notificationsInviteShown"
    }

    private init() {
        let defaults = UserDefaults.standard
        lockEnabled = defaults.bool(forKey: Keys.lock)
        isLocked = defaults.bool(forKey: Keys.lock)
        pushEnabled = defaults.object(forKey: Keys.push) as? Bool ?? true
        web.model = self
        network.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in self?.networkChanged(online: online) }
        }
        network.start(queue: DispatchQueue(label: "com.llcreativity.tubedesk.network"))
    }

    /// The first page, once the window is on screen.
    func start() {
        guard !started else { return }
        started = true
        if let path = pendingPath, let url = Config.url(forPath: path) { web.load(url) } else { web.load(Config.baseURL) }
        pendingPath = nil
        refreshPushPermission()
    }

    /// Opens a TubeDesk page, e.g. "/#/week" from a notification.
    func open(path: String?) {
        guard let path, Config.url(forPath: path) != nil else { return }
        if started { web.load(path: path) } else { pendingPath = path }
    }

    // MARK: - the page

    func pageLoaded() {
        firstPageShown = true
        pageError = nil
        Task { await syncPushDevice() }
    }

    func pageFailed(offline: Bool) {
        firstPageShown = true
        pageError = offline || !isOnline ? .offline : .unavailable
    }

    func retry() {
        pageError = nil
        web.retry()
    }

    private func networkChanged(online: Bool) {
        let cameBack = online && !isOnline
        isOnline = online
        if cameBack && pageError != nil { retry() }
    }

    // MARK: - sign-in

    func signIn(addChannel: Bool) {
        guard !isSigningIn else { return }
        isSigningIn = true
        Task {
            defer { isSigningIn = false }
            var extra: [URLQueryItem] = []
            if addChannel {
                guard let start = await web.addChannelStartPath(),
                      let items = URLComponents(string: start)?.queryItems else {
                    showMessage("Could not start", "TubeDesk could not start adding a channel. Pull down to refresh and try again.")
                    return
                }
                extra = items.filter { $0.name == "add" }
            }
            do {
                switch try await signInController.run(startPath: "/auth/app/start", extraQuery: extra) {
                case .signedIn(let session, let maxAge, let notices):
                    await web.storeSession(session, maxAge: maxAge)
                    web.load(pageURL(with: notices))
                    invitePushIfUseful()
                case .addPending(let code, let verifier):
                    let result = await web.completeAddChannel(code: code, verifier: verifier) ?? "failed"
                    web.load(pageURL(with: [URLQueryItem(name: "channels", value: result)]))
                case .refused(let reason):
                    web.load(pageURL(with: [URLQueryItem(name: "signin", value: reason)]))
                case .cancelled:
                    break
                }
            } catch {
                showMessage("Sign-in did not finish", error.localizedDescription)
            }
        }
    }

    private func pageURL(with query: [URLQueryItem]) -> URL {
        var parts = URLComponents(url: Config.baseURL, resolvingAgainstBaseURL: false)
        parts?.path = "/"
        parts?.queryItems = query.isEmpty ? nil : query
        return parts?.url ?? Config.baseURL
    }

    func signOut() {
        Task {
            if let token = pushToken { await web.syncPushDevice(token: token, enabled: false) }
            await web.signOut()
        }
    }

    // MARK: - notifications

    func refreshPushPermission() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status = settings.authorizationStatus
            Task { @MainActor in
                self.pushPermission = status
                if status == .authorized || status == .provisional || status == .ephemeral {
                    UIApplication.shared.registerForRemoteNotifications()
                }
            }
        }
    }

    /// After a sign-in, once: explain the two notices before iOS asks.
    private func invitePushIfUseful() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: Keys.pushAsked) else { return }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            Task { @MainActor in
                guard settings.authorizationStatus == .notDetermined else { return }
                defaults.set(true, forKey: Keys.pushAsked)
                self.showPushInvite = true
            }
        }
    }

    func askForPushPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            Task { @MainActor in
                self.pushPermission = granted ? .authorized : .denied
                self.setPushEnabled(granted)
                self.refreshPushPermission()
            }
        }
    }

    func setPushEnabled(_ on: Bool) {
        if on && pushPermission == .denied {
            openSystemSettings()
            return
        }
        pushEnabled = on
        UserDefaults.standard.set(on, forKey: Keys.push)
        if on && pushPermission == .notDetermined { askForPushPermission(); return }
        Task { await syncPushDevice() }
    }

    func pushTokenReceived(_ token: String) {
        pushToken = token
        Task { await syncPushDevice() }
    }

    private func syncPushDevice() async {
        guard let token = pushToken else { return }
        await web.syncPushDevice(token: token, enabled: pushEnabled)
    }

    func openSystemSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    }

    // MARK: - Face ID lock

    static var biometryName: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        default: return "your passcode"
        }
    }

    /// Turning the lock on asks for Face ID first, so nobody is locked out by surprise.
    func setLockEnabled(_ on: Bool) {
        guard on else {
            lockEnabled = false
            UserDefaults.standard.set(false, forKey: Keys.lock)
            return
        }
        authenticate(reason: "Turn on the lock for TubeDesk") { ok in
            guard ok else { return }
            self.lockEnabled = true
            UserDefaults.standard.set(true, forKey: Keys.lock)
        }
    }

    func unlock() {
        guard isLocked, !unlocking else { return }
        unlocking = true
        authenticate(reason: "Unlock TubeDesk") { ok in
            self.unlocking = false
            if ok { self.isLocked = false }
        }
    }

    private func authenticate(reason: String, then done: @escaping @MainActor (Bool) -> Void) {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // no passcode on this phone: there is nothing to lock with
            if lockEnabled { lockEnabled = false; UserDefaults.standard.set(false, forKey: Keys.lock) }
            showMessage("Set a passcode first", "The lock uses Face ID or your iPhone passcode. Set one in the iPhone's Settings, then turn the lock on here.")
            done(!lockEnabled)
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
            Task { @MainActor in done(ok) }
        }
    }

    func scenePhaseChanged(_ phase: ScenePhase) {
        switch phase {
        case .background:
            if lockEnabled { isLocked = true }
        case .inactive:
            isCovered = lockEnabled // the app switcher's picture shows no channel data
        case .active:
            isCovered = false
            if isLocked { unlock() }
            refreshPushPermission()
        @unknown default:
            break
        }
    }

    // MARK: - showing things

    func showMessage(_ title: String, _ text: String) {
        message = Message(title: title, text: text)
    }

    /// Opens a link outside TubeDesk: web pages in an in-app Safari, mail and YouTube in their own apps.
    func openExternal(_ url: URL) {
        let host = url.host?.lowercased() ?? ""
        let ownApp = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "studio.youtube.com"].contains(host)
        if (url.scheme == "https" || url.scheme == "http") && !ownApp {
            let safari = SFSafariViewController(url: url)
            safari.preferredControlTintColor = UIColor(named: "AccentColor")
            if !present(safari) { UIApplication.shared.open(url) }
        } else {
            UIApplication.shared.open(url)
        }
    }

    /// Opens the share sheet: save to Files, AirDrop, Mail, Messages…
    func share(_ items: [Any]) {
        let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = web.webView
            popover.sourceRect = CGRect(x: web.webView.bounds.midX, y: web.webView.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        _ = present(sheet)
    }

    /// Presents a UIKit screen over whatever is on top. Returns false if there is no window yet.
    @discardableResult
    func present(_ controller: UIViewController) -> Bool {
        let root = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow })?.rootViewController
        guard var top = root else { return false }
        while let next = top.presentedViewController { top = next }
        top.present(controller, animated: true)
        return true
    }
}
