import SwiftUI

@main
struct ShuxuanApp: App {
    var body: some Scene {
        WindowGroup {
            WebView()
                .background(Color(red: 0.09, green: 0.25, blue: 0.21))
                .ignoresSafeArea(edges: .bottom)
        }
    }
}
