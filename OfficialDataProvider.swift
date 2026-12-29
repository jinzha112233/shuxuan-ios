import Foundation

enum OfficialDataProviderError: LocalizedError {
    case unsupportedGame
    case invalidResponse
    case emptyData
    case networkUnavailable

    var errorDescription: String? {
        switch self {
        case .unsupportedGame:
            return "不支持的开奖数据类型。"
        case .invalidResponse:
            return "官方数据接口返回异常，请稍后重试。"
        case .emptyData:
            return "官方暂未返回可用开奖记录。"
        case .networkUnavailable:
            return "暂时无法连接官方数据服务，请检查网络后重试。"
        }
    }
}

actor OfficialDataProvider {
    private struct Draw: Codable {
        let issue: String
        let date: String
        let main: [Int]
        let special: [Int]
    }

    private struct Payload: Codable {
        let game: String
        let source: String
        let sourceUrl: String
        let fetchedAt: String
        var stale: Bool
        var warning: String?
        let draws: [Draw]
    }

    private struct Endpoint {
        let url: URL
        let referer: String
        let source: String
    }

    private let session = URLSession.shared
    private let fileManager = FileManager.default
    private let cacheLifetime: TimeInterval = 30 * 60
    private let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private lazy var dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }()

    func data(for game: String, force: Bool) async throws -> Data {
        guard game == "ssq" || game == "dlt" else {
            throw OfficialDataProviderError.unsupportedGame
        }

        let cached = try? readCache(for: game)
        if !force,
           let cached,
           let fetchedAt = isoFormatter.date(from: cached.fetchedAt),
           Date().timeIntervalSince(fetchedAt) < cacheLifetime {
            var fresh = cached
            fresh.stale = false
            fresh.warning = nil
            return try JSONEncoder().encode(fresh)
        }

        do {
            let fresh = try await fetchRemote(game: game)
            if let data = try? JSONEncoder().encode(fresh) {
                try? writeCache(data, for: game)
                return data
            }
            throw OfficialDataProviderError.invalidResponse
        } catch {
            if var cached {
                cached.stale = true
                cached.warning = "官方数据暂时无法更新，当前显示上次成功同步的缓存。"
                return try JSONEncoder().encode(cached)
            }
            if let providerError = error as? OfficialDataProviderError {
                throw providerError
            }
            if error is URLError {
                throw OfficialDataProviderError.networkUnavailable
            }
            throw OfficialDataProviderError.invalidResponse
        }
    }

    private func fetchRemote(game: String) async throws -> Payload {
        let endpoint = try endpoint(for: game)
        var request = URLRequest(url: endpoint.url)
        request.httpMethod = "GET"
        request.timeoutInterval = 30
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue(endpoint.referer, forHTTPHeaderField: "Referer")
        request.setValue(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            forHTTPHeaderField: "User-Agent"
        )

        let (data, response) = try await session.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse,
              (200..<300).contains(httpResponse.statusCode) else {
            throw OfficialDataProviderError.invalidResponse
        }

        let draws = try parseDraws(from: data, game: game)
        guard !draws.isEmpty else {
            throw OfficialDataProviderError.emptyData
        }
        return Payload(
            game: game,
            source: endpoint.source,
            sourceUrl: endpoint.url.absoluteString,
            fetchedAt: isoFormatter.string(from: Date()),
            stale: false,
            warning: nil,
            draws: draws
        )
    }

    private func endpoint(for game: String) throws -> Endpoint {
        switch game {
        case "ssq":
            return Endpoint(
                url: URL(string: "https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice?name=ssq&issueCount=100")!,
                referer: "https://www.cwl.gov.cn/",
                source: "中国福彩网"
            )
        case "dlt":
            return Endpoint(
                url: URL(string: "https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=100&is498=1&pageNo=1")!,
                referer: "https://www.lottery.gov.cn/",
                source: "中国体彩网"
            )
        default:
            throw OfficialDataProviderError.unsupportedGame
        }
    }

    private func parseDraws(from data: Data, game: String) throws -> [Draw] {
        let object = try JSONSerialization.jsonObject(with: data)
        guard let root = object as? [String: Any] else {
            throw OfficialDataProviderError.invalidResponse
        }

        let rows: [[String: Any]]
        if game == "ssq" {
            guard let result = root["result"] as? [[String: Any]] else {
                throw OfficialDataProviderError.invalidResponse
            }
            rows = result
        } else {
            guard let value = root["value"] as? [String: Any],
                  let list = value["list"] as? [[String: Any]] else {
                throw OfficialDataProviderError.invalidResponse
            }
            rows = list
        }

        let draws = try rows.map { row in
            if game == "ssq" {
                guard let issue = text(row["code"]),
                      let rawDate = text(row["date"]),
                      let red = text(row["red"]),
                      let blue = text(row["blue"]),
                      let main = integers(in: red),
                      let specialNumber = Int(blue.trimmingCharacters(in: .whitespacesAndNewlines)) else {
                    throw OfficialDataProviderError.invalidResponse
                }
                let date = rawDate.components(separatedBy: "(").first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                return try validatedDraw(
                    issue: issue,
                    date: date,
                    main: main,
                    special: [specialNumber],
                    game: game
                )
            }

            guard let issue = text(row["lotteryDrawNum"]),
                  let date = text(row["lotteryDrawTime"]),
                  let result = text(row["lotteryDrawResult"]),
                  let numbers = integers(in: result),
                  numbers.count == 7 else {
                throw OfficialDataProviderError.invalidResponse
            }
            return try validatedDraw(
                issue: issue,
                date: date,
                main: Array(numbers.prefix(5)),
                special: Array(numbers.suffix(2)),
                game: game
            )
        }

        return draws.sorted { left, right in
            if left.date != right.date {
                return left.date > right.date
            }
            return left.issue.compare(right.issue, options: .numeric) == .orderedDescending
        }
    }

    private func validatedDraw(issue: String, date: String, main: [Int], special: [Int], game: String) throws -> Draw {
        let expectedMainCount = game == "ssq" ? 6 : 5
        let expectedSpecialCount = game == "ssq" ? 1 : 2
        let mainRange = game == "ssq" ? 1...33 : 1...35
        let specialRange = game == "ssq" ? 1...16 : 1...12
        let sortedMain = main.sorted()
        let sortedSpecial = special.sorted()
        let trimmedIssue = issue.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !trimmedIssue.isEmpty,
              isValidDay(date),
              sortedMain.count == expectedMainCount,
              sortedSpecial.count == expectedSpecialCount,
              Set(sortedMain).count == expectedMainCount,
              Set(sortedSpecial).count == expectedSpecialCount,
              sortedMain.allSatisfy(mainRange.contains),
              sortedSpecial.allSatisfy(specialRange.contains) else {
            throw OfficialDataProviderError.invalidResponse
        }
        return Draw(issue: trimmedIssue, date: date, main: sortedMain, special: sortedSpecial)
    }

    private func integers(in text: String) -> [Int]? {
        let separators = CharacterSet(charactersIn: ", \t\r\n")
        let tokens = text.components(separatedBy: separators).filter { !$0.isEmpty }
        guard !tokens.isEmpty else { return nil }
        var values: [Int] = []
        for token in tokens {
            guard let value = Int(token) else { return nil }
            values.append(value)
        }
        return values
    }

    private func text(_ value: Any?) -> String? {
        if let value = value as? String {
            return value
        }
        if let value = value as? NSNumber {
            return value.stringValue
        }
        return nil
    }

    private func isValidDay(_ value: String) -> Bool {
        guard value.count == 10, let date = dayFormatter.date(from: value) else {
            return false
        }
        return dayFormatter.string(from: date) == value
    }

    private func cacheURL(for game: String) throws -> URL {
        let applicationSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        let caches = fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first
        guard let base = applicationSupport ?? caches else {
            throw OfficialDataProviderError.invalidResponse
        }
        let directory = base.appendingPathComponent("Shuxuan", isDirectory: true)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory.appendingPathComponent(game + ".json")
    }

    private func readCache(for game: String) throws -> Payload {
        let data = try Data(contentsOf: cacheURL(for: game))
        return try JSONDecoder().decode(Payload.self, from: data)
    }

    private func writeCache(_ data: Data, for game: String) throws {
        try data.write(to: cacheURL(for: game), options: .atomic)
    }
}
