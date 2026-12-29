import Foundation
import WebKit

final class LocalSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "shuxuan"

    private let wwwDirectory = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true)
    private let lock = NSLock()
    private var stoppedTasks = Set<ObjectIdentifier>()

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let identifier = ObjectIdentifier(urlSchemeTask)
        lock.lock()
        let wasStopped = stoppedTasks.contains(identifier)
        stoppedTasks.remove(identifier)
        lock.unlock()
        guard !wasStopped else { return }

        guard let url = urlSchemeTask.request.url,
              url.scheme == Self.scheme,
              url.host == "local",
              let method = urlSchemeTask.request.httpMethod?.uppercased(),
              method == "GET" || method == "HEAD" else {
            fail(urlSchemeTask, with: .unsupportedURL)
            return
        }

        guard let decodedPath = url.path.removingPercentEncoding,
              !decodedPath.contains("\\"),
              !decodedPath.contains("\0") else {
            fail(urlSchemeTask, with: .badURL)
            return
        }

        let components = decodedPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard components.allSatisfy({ $0 != "." && $0 != ".." && !$0.contains(":") }) else {
            fail(urlSchemeTask, with: .badURL)
            return
        }

        let relativePath = components.isEmpty ? "index.html" : components.joined(separator: "/")
        let root = wwwDirectory.standardizedFileURL.resolvingSymlinksInPath()
        let fileURL = root.appendingPathComponent(relativePath).standardizedFileURL.resolvingSymlinksInPath()
        let rootPrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        guard fileURL.path.hasPrefix(rootPrefix) else {
            fail(urlSchemeTask, with: .badURL)
            return
        }

        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDirectory),
              !isDirectory.boolValue,
              let data = try? Data(contentsOf: fileURL) else {
            fail(urlSchemeTask, with: .fileDoesNotExist)
            return
        }

        let headers = [
            "Content-Type": mimeType(for: fileURL.pathExtension),
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff"
        ]
        guard let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            fail(urlSchemeTask, with: .cannotParseResponse)
            return
        }

        guard !isStopped(urlSchemeTask) else { return }
        urlSchemeTask.didReceive(response)
        if method != "HEAD" {
            guard !isStopped(urlSchemeTask) else { return }
            urlSchemeTask.didReceive(data)
        }
        guard !isStopped(urlSchemeTask) else { return }
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        lock.lock()
        stoppedTasks.insert(ObjectIdentifier(urlSchemeTask))
        lock.unlock()
    }

    private func isStopped(_ task: WKURLSchemeTask) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return stoppedTasks.contains(ObjectIdentifier(task))
    }

    private func fail(_ task: WKURLSchemeTask, with code: URLError.Code) {
        guard !isStopped(task) else { return }
        task.didFailWithError(URLError(code))
    }

    private func mimeType(for pathExtension: String) -> String {
        switch pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "js": return "text/javascript; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        default: return "application/octet-stream"
        }
    }
}
