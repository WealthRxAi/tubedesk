import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

/// Google sign-in for the app.
///
/// Google does not allow its sign-in page inside an app's web view, so it runs in the iPhone's sign-in sheet
/// (ASWebAuthenticationSession). The server ends the sign-in by sending the sheet to tubedesk://signin with a
/// one-time code; the app trades that code, together with a secret only it holds (PKCE), for a session, and puts
/// the session in the web view's cookies. No session ever travels in an address.
@MainActor
final class SignInController {
    enum Outcome {
        /// Signed in: the session to store and the notices to show on the first page (welcome=new, channels=…).
        case signedIn(session: String, maxAge: TimeInterval, notices: [URLQueryItem])
        /// "Add another channel": Google is done; the app finishes it with this code and verifier and its own
        /// session (POST /auth/app/add-complete). Nothing is connected before that.
        case addPending(code: String, verifier: String)
        /// The server stopped the sign-in for a reason the sign-in page explains (signin=cancelled, needs_youtube…).
        case refused(reason: String)
        /// The person closed the sheet.
        case cancelled
    }

    enum SignInError: LocalizedError {
        case couldNotStart, badAnswer, server(String)
        var errorDescription: String? {
            switch self {
            case .couldNotStart: return "The sign-in window could not open. Try again."
            case .badAnswer: return "TubeDesk sent back an answer the app did not understand. Try again."
            case .server(let message): return message
            }
        }
    }

    private var session: ASWebAuthenticationSession?
    private var anchor: AnchorProvider?

    /// Runs a sign-in. `startPath` is /auth/app/start, plus `add=<ticket>` when adding a channel.
    func run(startPath: String, extraQuery: [URLQueryItem] = []) async throws -> Outcome {
        let verifier = Self.makeVerifier()
        guard var parts = URLComponents(url: Config.baseURL, resolvingAgainstBaseURL: false) else { throw SignInError.couldNotStart }
        parts.path = startPath
        parts.queryItems = extraQuery + [URLQueryItem(name: "challenge", value: Self.challenge(for: verifier))]
        guard let startURL = parts.url else { throw SignInError.couldNotStart }

        let callback: URL
        do {
            callback = try await present(startURL)
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            return .cancelled
        }

        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first(where: { $0.name == name })?.value }
        if let code = value("code"), value("mode") == "add" {
            return .addPending(code: code, verifier: verifier)
        }
        if let code = value("code") {
            let (token, maxAge) = try await exchange(code: code, verifier: verifier)
            let notices = items.filter { $0.name == "welcome" || $0.name == "channels" }
            return .signedIn(session: token, maxAge: maxAge, notices: notices)
        }
        if let reason = value("signin") { return .refused(reason: reason) }
        throw SignInError.badAnswer
    }

    // MARK: - the sign-in sheet

    private func present(_ url: URL) async throws -> URL {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? ASPresentationAnchor()
        let provider = AnchorProvider(anchor: window)
        anchor = provider

        return try await withCheckedThrowingContinuation { continuation in
            let once = ResumeOnce(continuation)
            let sheet = ASWebAuthenticationSession(url: url, callbackURLScheme: Config.callbackScheme) { callbackURL, error in
                if let callbackURL {
                    once.resume(returning: callbackURL)
                } else {
                    once.resume(throwing: error ?? ASWebAuthenticationSessionError(.canceledLogin))
                }
            }
            sheet.presentationContextProvider = provider
            // Shares Safari's sign-ins, so a person already signed in to Google there needs only one tap.
            sheet.prefersEphemeralWebBrowserSession = false
            session = sheet
            if !sheet.start() { once.resume(throwing: SignInError.couldNotStart) }
        }
    }

    // MARK: - code for session

    private struct ExchangeAnswer: Decodable { let session: String; let maxAge: Double }
    private struct ErrorAnswer: Decodable { let error: String }

    private func exchange(code: String, verifier: String) async throws -> (String, TimeInterval) {
        var request = URLRequest(url: Config.baseURL.appendingPathComponent("auth/app/exchange"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("tubedesk", forHTTPHeaderField: "X-Requested-With")
        request.httpBody = try JSONEncoder().encode(["code": code, "verifier": verifier])
        request.timeoutInterval = 30
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            let message = (try? JSONDecoder().decode(ErrorAnswer.self, from: data))?.error
            throw SignInError.server(message ?? "TubeDesk could not finish the sign-in. Try again.")
        }
        guard let answer = try? JSONDecoder().decode(ExchangeAnswer.self, from: data), !answer.session.isEmpty else {
            throw SignInError.badAnswer
        }
        return (answer.session, answer.maxAge)
    }

    // MARK: - PKCE (RFC 7636)

    static func makeVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "No secure random bytes")
        return base64URL(Data(bytes))
    }

    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

/// Tells the sign-in sheet which window to appear over.
private final class AnchorProvider: NSObject, ASWebAuthenticationPresentationContextProviding {
    let anchor: ASPresentationAnchor
    init(anchor: ASPresentationAnchor) { self.anchor = anchor }
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor }
}

/// A continuation that ignores a second answer, so the sheet can never resume it twice.
private final class ResumeOnce {
    private var continuation: CheckedContinuation<URL, Error>?
    private let lock = NSLock()
    init(_ continuation: CheckedContinuation<URL, Error>) { self.continuation = continuation }

    func resume(returning url: URL) { take()?.resume(returning: url) }
    func resume(throwing error: Error) { take()?.resume(throwing: error) }

    private func take() -> CheckedContinuation<URL, Error>? {
        lock.lock(); defer { lock.unlock() }
        let c = continuation
        continuation = nil
        return c
    }
}
