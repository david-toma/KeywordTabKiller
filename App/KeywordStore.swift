import Foundation

final class KeywordStore: ObservableObject {
    @Published private(set) var config = BlockerConfig()
    @Published private(set) var lastContact: Date?
    @Published private(set) var problems: [String] = []

    struct DelayOption: Hashable {
        let minutes: Int
        let label: String
    }

    static let delayOptions: [DelayOption] = [
        DelayOption(minutes: 0, label: "Off"),
        DelayOption(minutes: 10, label: "10 minutes"),
        DelayOption(minutes: 60, label: "1 hour"),
        DelayOption(minutes: 24 * 60, label: "24 hours"),
    ]

    static func delayLabel(_ minutes: Int) -> String {
        delayOptions.first { $0.minutes == minutes }?.label ?? "\(minutes) minutes"
    }

    init() { reload() }

    /// Re-reads the shared config (also applies delayed changes that are due).
    func reload() {
        let latest = SharedStore.load()
        if latest != config { config = latest }
        lastContact = SharedStore.lastContact
        problems = SharedStore.problems
    }

    /// Edits the latest stored config (the extension may have applied due changes) and saves it.
    private func update(_ change: (inout BlockerConfig) -> Void) {
        var latest = SharedStore.load()
        change(&latest)
        SharedStore.save(latest)
        config = latest
    }

    @discardableResult
    func addRule(_ raw: String, wholeWord: Bool) -> Bool {
        var cleared = false
        update { cleared = $0.addRule(raw, wholeWord: wholeWord) }
        return cleared
    }

    func removeRules(at offsets: IndexSet) {
        let words = offsets.compactMap { config.rules.indices.contains($0) ? config.rules[$0].word : nil }
        update { cfg in words.forEach { cfg.removeRule($0) } }
    }

    @discardableResult
    func addAllow(_ raw: String) -> Bool {
        var cleared = false
        update { cleared = $0.addAllow(raw) }
        return cleared
    }

    func removeAllow(at offsets: IndexSet) {
        let entries = offsets.compactMap { config.allow.indices.contains($0) ? config.allow[$0] : nil }
        update { cfg in entries.forEach { cfg.removeAllow($0) } }
    }

    func cancelPending(_ id: UUID) {
        update { $0.cancelPending(id) }
    }

    func setBlockAction(_ action: BlockAction) {
        update { $0.blockAction = action }
    }

    func setCheckPageTitle(_ on: Bool) {
        update { $0.setCheckPageTitle(on) }
    }

    func setRemovalDelay(_ minutes: Int) {
        update { $0.setRemovalDelay(minutes) }
    }
}
