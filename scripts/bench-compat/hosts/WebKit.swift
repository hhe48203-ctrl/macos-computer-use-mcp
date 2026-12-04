import AppKit
import WebKit

final class Fixture: NSObject, NSApplicationDelegate, WKUIDelegate {
    let url: URL
    let size: NSSize
    let title: String
    var windows: [NSWindow] = []

    init(url: URL, width: Double, height: Double, title: String) {
        self.url = url
        self.size = NSSize(width: width, height: height)
        self.title = title
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        let window = makeWindow(web, size: size, title: title)
        web.load(URLRequest(url: url))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func makeWindow(_ web: WKWebView, size: NSSize, title: String) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                              styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = title
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        windows.append(window)
        return window
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let child = WKWebView(frame: .zero, configuration: configuration)
        child.uiDelegate = self
        makeWindow(child, size: NSSize(width: 320, height: 220), title: "Compatibility Child").orderFront(nil)
        return child
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

@main struct FixtureMain {
    static func main() {
        let env = ProcessInfo.processInfo.environment
        guard let url = env["CU_COMPAT_URL"].flatMap(URL.init(string:)),
              url.scheme == "http", url.host == "127.0.0.1", url.port != nil,
              let width = env["CU_COMPAT_WIDTH"].flatMap(Double.init),
              let height = env["CU_COMPAT_HEIGHT"].flatMap(Double.init) else { exit(2) }
        let fixture = Fixture(url: url, width: width, height: height, title: env["CU_COMPAT_TITLE"] ?? "CUA Compatibility")
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.delegate = fixture
        withExtendedLifetime(fixture) { app.run() }
    }
}
