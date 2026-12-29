import Foundation
import WebKit

final class NativeBridge: NSObject, WKScriptMessageHandler {
    static let messageName = "shuxuan"

    weak var webView: WKWebView?
    private let provider = OfficialDataProvider()

    let userScript = WKUserScript(
        source: """
        (function () {
          'use strict';
          if (typeof window.shuxuanFetch === 'function') return;
          const pending = new Map();
          let sequence = 0;

          window.__shuxuanNativeCallback = function (message) {
            if (!message || message.id === undefined) return;
            const id = String(message.id);
            const request = pending.get(id);
            if (!request) return;
            pending.delete(id);
            window.clearTimeout(request.timeout);
            if (message.error) request.reject(new Error(String(message.error)));
            else request.resolve(message.result);
          };

          window.shuxuanFetch = function (game, force) {
            return new Promise(function (resolve, reject) {
              sequence += 1;
              const id = Date.now().toString(36) + '-' + sequence.toString(36) + '-' + Math.random().toString(36).slice(2);
              const timeout = window.setTimeout(function () {
                pending.delete(id);
                reject(new Error('原生数据服务响应超时，请重试。'));
              }, 45000);
              pending.set(id, { resolve: resolve, reject: reject, timeout: timeout });
              try {
                window.webkit.messageHandlers.shuxuan.postMessage({ id: id, game: game, force: Boolean(force) });
              } catch (error) {
                window.clearTimeout(timeout);
                pending.delete(id);
                reject(error);
              }
            });
          };
        })();
        """,
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
    )

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == Self.messageName,
              let body = message.body as? [String: Any],
              let id = body["id"] as? String,
              !id.isEmpty,
              id.count <= 160,
              let game = body["game"] as? String else { return }
        let force = body["force"] as? Bool ?? false
        let provider = self.provider

        Task { [weak self] in
            do {
                guard game == "ssq" || game == "dlt" else {
                    throw OfficialDataProviderError.unsupportedGame
                }
                let data = try await provider.data(for: game, force: force)
                let result = try JSONSerialization.jsonObject(with: data)
                await self?.deliver(id: id, result: result, error: nil)
            } catch {
                let message = (error as? LocalizedError)?.errorDescription ?? "暂时无法读取官方开奖数据，请稍后重试。"
                await self?.deliver(id: id, result: nil, error: message)
            }
        }
    }

    @MainActor
    private func deliver(id: String, result: Any?, error: String?) {
        var envelope: [String: Any] = ["id": id]
        if let result {
            envelope["result"] = result
        }
        if let error {
            envelope["error"] = error
        }
        guard JSONSerialization.isValidJSONObject(envelope),
              let json = try? JSONSerialization.data(withJSONObject: envelope) else { return }

        let encoded = json.base64EncodedString()
        let script = """
        (function () {
          const bytes = Uint8Array.from(atob('\(encoded)'), function (character) { return character.charCodeAt(0); });
          const message = JSON.parse(new TextDecoder().decode(bytes));
          if (window.__shuxuanNativeCallback) window.__shuxuanNativeCallback(message);
        })();
        """
        webView?.evaluateJavaScript(script, completionHandler: nil)
    }
}
