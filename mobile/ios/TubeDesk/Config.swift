import Foundation

/// Fixed facts about this build of the app.
enum Config {
    /// The hosted TubeDesk the app shows. A test build can point elsewhere with the TubeDeskBaseURL key in Info.plist.
    static let baseURL: URL = {
        if let text = Bundle.main.object(forInfoDictionaryKey: "TubeDeskBaseURL") as? String,
           let url = URL(string: text), url.scheme == "https", url.host != nil {
            return url
        }
        return URL(string: "https://app.gettubedesk.com")!
    }()

    static var host: String { baseURL.host ?? "app.gettubedesk.com" }

    /// Where the server sends the sign-in sheet back to: tubedesk://signin?code=…
    static let callbackScheme = "tubedesk"

    /// Links the app adds to the web app's menus, handled natively: tubedesk-app://settings
    static let nativeScheme = "tubedesk-app"

    /// The server's session cookie, set in the web view after sign-in.
    static let sessionCookie = "td_session"

    static var appVersion: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "1.0"
    }

    /// Which Apple push service the device token belongs to. Builds run from Xcode use the sandbox.
    static var pushEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    static let helpURL = URL(string: "https://gettubedesk.com/help.html")!
    static let privacyURL = URL(string: "https://gettubedesk.com/privacy.html")!
    static let termsURL = URL(string: "https://gettubedesk.com/terms.html")!

    /// A path on TubeDesk ("/#/week") as a full address, or nil if it points anywhere else.
    static func url(forPath path: String) -> URL? {
        guard path.hasPrefix("/"), !path.hasPrefix("//"),
              let url = URL(string: path, relativeTo: baseURL)?.absoluteURL,
              url.host == host else { return nil }
        return url
    }
}
