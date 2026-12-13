import SafariServices
import os.log

/// Receives native messages from background.js and replies with the blocker config.
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private let log = Logger(subsystem: "com.keywordblocker.app.extension", category: "native")

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let message = request?.userInfo?[SFExtensionMessageKey]
        log.debug("Received message: \(String(describing: message), privacy: .public)")

        // Both "getConfig" (v2) and "getKeywords" (v1) get the full payload; it includes
        // the v1 "keywords" array too. load() also applies any delayed changes that are due.
        let config = SharedStore.load()
        let problems = (message as? [String: Any])?["problems"] as? [String] ?? []
        SharedStore.recordContact(problems: problems)

        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: config.extensionPayload]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
