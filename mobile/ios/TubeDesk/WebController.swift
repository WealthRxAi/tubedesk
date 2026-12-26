import UIKit
import WebKit

/// The web view that shows TubeDesk, and everything the app does around it: which links stay inside, sign-in,
/// downloads and "Print or save as PDF" through the share sheet, pull to refresh, and the offline screen.
@MainActor
final class WebController: NSObject {
    let webView: WKWebView
    weak var model: AppModel?
    private var downloads: [ObjectIdentifier: URL] = [:]

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        // "TubeDeskApp/…" tells the web app it is inside the iPhone app (it then skips its own install hints)
        configuration.applicationNameForUserAgent = "Mobile/15E148 TubeDeskApp/\(Config.appVersion)"
        configuration.allowsInlineMediaPlayback = true
        configuration.dataDetectorTypes = []
        let content = WKUserContentController()
        content.addUserScript(WKUserScript(source: InAppScript.source, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        configuration.userContentController = content

        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()

        content.add(ScriptBridge(self), name: InAppScript.handlerName)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = .white
        webView.scrollView.backgroundColor = .white
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pulledToRefresh), for: .valueChanged)
        webView.scrollView.refreshControl = refresh
    }

    // MARK: - loading

    func load(_ url: URL) {
        model?.pageError = nil
        webView.load(URLRequest(url: url))
    }

    func load(path: String) {
        if let url = Config.url(forPath: path) { load(url) }
    }

    func retry() {
        if let url = webView.url, url.host == Config.host { load(url) } else { load(Config.baseURL) }
    }

    @objc private func pulledToRefresh() {
        if webView.url == nil { load(Config.baseURL) } else { webView.reload() }
    }

    /// Puts a session from the sign-in into the web view's cookies, exactly as the server would have set it.
    func storeSession(_ token: String, maxAge: TimeInterval) async {
        let properties: [HTTPCookiePropertyKey: Any] = [
            .name: Config.sessionCookie,
            .value: token,
            .domain: Config.host,
            .path: "/",
            .secure: "TRUE",
            .expires: Date().addingTimeInterval(maxAge),
            .sameSitePolicy: "lax",
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
        ]
        guard let cookie = HTTPCookie(properties: properties) else { return }
        let store = webView.configuration.websiteDataStore.httpCookieStore
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            store.setCookie(cookie) { done.resume() }
        }
    }

    // MARK: - calling the signed-in page

    /// Runs a small fetch inside the TubeDesk page, so it carries the page's own session and origin.
    /// Runs in the app's own script world: the page's scripts cannot see or change it.
    /// Every script here returns a value (never undefined).
    private func callPage(_ body: String, _ arguments: [String: Any] = [:]) async -> Any? {
        guard webView.url?.host == Config.host else { return nil }
        return await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
            webView.callAsyncJavaScript(body, arguments: arguments, in: nil, in: .defaultClient) { result in
                switch result {
                case .success(let value): done.resume(returning: value)
                case .failure: done.resume(returning: nil)
                }
            }
        }
    }

    /// Registers (or removes) this phone's push token for the signed-in account. Returns the HTTP status, or nil.
    @discardableResult
    func syncPushDevice(token: String, enabled: Bool) async -> Int? {
        let body = """
        if (!document.querySelector('.shell')) return 0;
        const r = await fetch('/api/app/push/devices', { method: enabled ? 'POST' : 'DELETE',
          headers: { 'content-type': 'application/json', 'x-requested-with': 'tubedesk' },
          body: JSON.stringify({ token, environment }) });
        return r.status;
        """
        let status = await callPage(body, ["token": token, "enabled": enabled, "environment": Config.pushEnvironment])
        return (status as? NSNumber)?.intValue
    }

    /// "Add another channel": a short ticket from the signed-in page for the sign-in sheet.
    func addChannelStartPath() async -> String? {
        let body = """
        const r = await fetch('/auth/app/add-ticket', { method: 'POST', headers: { 'x-requested-with': 'tubedesk' } });
        if (!r.ok) return '';
        return (await r.json()).start || '';
        """
        let start = await callPage(body) as? String
        return start?.isEmpty == false ? start : nil
    }

    /// Finishes "Add another channel" with the code from the sign-in sheet, this app's verifier and the page's session.
    /// Returns the outcome the web app shows (added, limit, taken, none, failed), or nil.
    func completeAddChannel(code: String, verifier: String) async -> String? {
        let body = """
        const r = await fetch('/auth/app/add-complete', { method: 'POST',
          headers: { 'content-type': 'application/json', 'x-requested-with': 'tubedesk' },
          body: JSON.stringify({ code, verifier }) });
        if (!r.ok) return '';
        return (await r.json()).channels || '';
        """
        let result = await callPage(body, ["code": code, "verifier": verifier]) as? String
        return result?.isEmpty == false ? result : nil
    }

    func signOut() async {
        _ = await callPage("await fetch('/auth/signout', { method: 'POST', headers: { 'x-requested-with': 'tubedesk' } }); return true;")
        load(Config.baseURL)
    }

    // MARK: - PDF of the current page

    /// The page as a PDF laid out with its print styles (what "Print or save as PDF" gives on a computer).
    func pageAsPDF(named title: String) -> URL? {
        let renderer = PDFPageRenderer()
        renderer.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, renderer.paperRect, [kCGPDFContextTitle as String: title])
        renderer.prepare(forDrawingPages: NSRange(location: 0, length: renderer.numberOfPages))
        let bounds = UIGraphicsGetPDFContextBounds()
        for page in 0..<renderer.numberOfPages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: page, in: bounds)
        }
        UIGraphicsEndPDFContext()
        guard renderer.numberOfPages > 0 else { return nil }
        let safe = title.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>")).joined(separator: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(safe).pdf")
        do { try (data as Data).write(to: url, options: .atomic) } catch { return nil }
        return url
    }

    fileprivate func handle(message: [String: Any]) {
        switch message["type"] as? String {
        case "print":
            let page = (message["title"] as? String ?? "TubeDesk").replacingOccurrences(of: " | TubeDesk", with: "")
            if let url = pageAsPDF(named: "TubeDesk \(page)") { model?.share([url]) }
        default:
            break
        }
    }
}

// MARK: - navigation

extension WebController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if navigationAction.shouldPerformDownload { return decisionHandler(.download) }
        switch Router.decide(url, isMainFrame: navigationAction.targetFrame?.isMainFrame ?? true) {
        case .allow:
            decisionHandler(.allow)
        case .signIn(let addChannel):
            decisionHandler(.cancel)
            model?.signIn(addChannel: addChannel)
        case .settings:
            decisionHandler(.cancel)
            model?.showSettings = true
        case .external(let target):
            decisionHandler(.cancel)
            model?.openExternal(target)
        case .block:
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
           disposition.lowercased().hasPrefix("attachment") {
            return decisionHandler(.download)
        }
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.refreshControl?.endRefreshing()
        model?.pageError = nil
        model?.pageLoaded()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        retry()
    }

    private func failed(_ error: Error) {
        webView.scrollView.refreshControl?.endRefreshing()
        let e = error as NSError
        // a load the app itself stopped (a link handled natively, a download): not a problem
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && (e.code == 102 || e.code == 101) { return }
        model?.pageFailed(offline: e.domain == NSURLErrorDomain && [
            NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut,
            NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed,
            NSURLErrorInternationalRoamingOff, NSURLErrorDataNotAllowed,
        ].contains(e.code))
    }
}

// MARK: - new windows, alerts

extension WebController: WKUIDelegate {
    /// A link that asks for a new window: TubeDesk's own pages open here, anything else outside the app.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if url.host == Config.host { webView.load(navigationAction.request) } else { model?.openExternal(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        guard model?.present(alert) == true else { return completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        guard model?.present(alert) == true else { return completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
        guard model?.present(alert) == true else { return completionHandler(nil) }
    }
}

// MARK: - downloads: data export, Shorts, thumbnails

extension WebController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            return completionHandler(nil)
        }
        let name = suggestedFilename.isEmpty ? "TubeDesk download" : suggestedFilename
        let destination = folder.appendingPathComponent(name)
        downloads[ObjectIdentifier(download)] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        model?.share([file])
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        model?.showMessage("The download did not finish", "Check your connection and try again.")
    }
}

/// Lays a page out on US Letter paper with half-inch margins.
private final class PDFPageRenderer: UIPrintPageRenderer {
    private let page = CGRect(x: 0, y: 0, width: 612, height: 792)
    override var paperRect: CGRect { page }
    override var printableRect: CGRect { page.insetBy(dx: 36, dy: 36) }
}

/// Passes messages from the page to the controller without the page keeping the controller alive.
private final class ScriptBridge: NSObject, WKScriptMessageHandler {
    weak var controller: WebController?
    init(_ controller: WebController) { self.controller = controller }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host == Config.host,
              let body = message.body as? [String: Any] else { return }
        Task { @MainActor in self.controller?.handle(message: body) }
    }
}
