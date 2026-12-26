import Foundation

/// What the app does with a link the web view is about to open.
enum LinkAction: Equatable {
    /// Open it in the web view.
    case allow
    /// Google sign-in: never inside the web view (Google refuses it there). Runs in the sign-in sheet instead.
    case signIn(addChannel: Bool)
    /// The app's own settings screen.
    case settings
    /// Somewhere else on the web, or mail: Safari, Mail or the matching app.
    case external(URL)
    /// Nothing happens.
    case block
}

enum Router {
    /// Hosts that take payments. The app sells nothing, so they are never opened from it.
    private static let paymentHosts = ["stripe.com", "checkout.stripe.com", "billing.stripe.com"]

    static func decide(_ url: URL, isMainFrame: Bool) -> LinkAction {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == Config.nativeScheme {
            return url.host == "settings" ? .settings : .block
        }
        if ["about", "blob", "data"].contains(scheme) { return .allow }
        if ["mailto", "tel", "sms"].contains(scheme) { return .external(url) }
        guard scheme == "https" || scheme == "http" else { return .block }

        let host = url.host?.lowercased() ?? ""
        if paymentHosts.contains(where: { host == $0 || host.hasSuffix("." + $0) }) { return .block }
        if host == "accounts.google.com" { return .signIn(addChannel: false) }
        if host == Config.host.lowercased() {
            if url.path == "/auth/google" || url.path.hasPrefix("/auth/google/") {
                let add = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                    .queryItems?.contains(where: { $0.name == "add" && $0.value == "1" }) ?? false
                return .signIn(addChannel: add)
            }
            return .allow
        }
        // a frame inside a TubeDesk page: the page's own content policy decides what may load there
        if !isMainFrame { return .allow }
        return .external(url)
    }
}
