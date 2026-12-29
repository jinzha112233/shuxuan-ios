import SwiftUI
import UIKit
import WebKit

struct WebView: UIViewRepresentable {
    func makeCoordinator() -> WebViewCoordinator {
        WebViewCoordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.setURLSchemeHandler(
            context.coordinator.schemeHandler,
            forURLScheme: LocalSchemeHandler.scheme
        )
        configuration.userContentController.add(context.coordinator.bridge, name: NativeBridge.messageName)
        configuration.userContentController.addUserScript(context.coordinator.bridge.userScript)

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = false
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        context.coordinator.bridge.webView = webView

        let startURL = URL(string: "shuxuan://local/index.html")!
        webView.load(URLRequest(url: startURL, cachePolicy: .reloadIgnoringLocalCacheData))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: WebViewCoordinator) {
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.configuration.userContentController.removeAllUserScripts()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: NativeBridge.messageName)
        coordinator.bridge.webView = nil
    }
}

final class WebViewCoordinator: NSObject, WKNavigationDelegate {
    let bridge = NativeBridge()
    let schemeHandler = LocalSchemeHandler()

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        if url.scheme == LocalSchemeHandler.scheme {
            decisionHandler(url.host == "local" ? .allow : .cancel)
            return
        }

        if url.scheme == "https" || url.scheme == "http" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }
}
