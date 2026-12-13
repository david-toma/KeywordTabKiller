import Foundation

// MARK: - Model

/// One blocked word. `wholeWord` rules only match when the word is not part of a longer word
/// (so "ass" does not match "class"); otherwise the word matches anywhere in the address.
struct BlockRule: Codable, Hashable {
    var word: String
    var wholeWord: Bool
}

/// What the extension does when a page matches.
enum BlockAction: String, Codable, CaseIterable {
    case blockPage
    case closeTab
}

/// A change that weakens blocking. When a removal delay is set it is queued and only applied
/// once `effectiveAt` has passed, so a block can't be undone on impulse.
struct PendingChange: Codable, Identifiable, Hashable {
    enum Kind: String, Codable {
        case removeWord, addAllow, setDelay, disableTitleCheck
    }

    var id = UUID()
    var kind: Kind
    var value: String
    var effectiveAt: Date
}

/// Everything the app edits and the extension reads.
struct BlockerConfig: Equatable {
    var rules: [BlockRule] = []
    /// Exceptions: a domain (e.g. "wikipedia.org") is never blocked; any other entry is a phrase
    /// that is ignored while matching (e.g. "class" when "ass" is blocked).
    var allow: [String] = []
    var blockAction: BlockAction = .closeTab
    var checkPageTitle = false
    var removalDelayMinutes = 0
    var pending: [PendingChange] = []
    /// 2 = saved by 1.1.2 or later, where closing the tab is the default again.
    var settingsVersion = 2
}

extension BlockerConfig: Codable {
    enum CodingKeys: String, CodingKey {
        case rules, allow, blockAction, checkPageTitle, removalDelayMinutes, pending, settingsVersion
    }

    // Every field is optional so older or partial data still decodes.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        rules = try c.decodeIfPresent([BlockRule].self, forKey: .rules) ?? []
        allow = try c.decodeIfPresent([String].self, forKey: .allow) ?? []
        // 1.1.0 and 1.1.1 saved "blockPage" as their default, so go back to closing once.
        let savedVersion = try c.decodeIfPresent(Int.self, forKey: .settingsVersion) ?? 1
        let savedAction = (try? c.decodeIfPresent(BlockAction.self, forKey: .blockAction)) ?? .closeTab
        blockAction = savedVersion >= 2 ? savedAction : .closeTab
        settingsVersion = 2
        checkPageTitle = try c.decodeIfPresent(Bool.self, forKey: .checkPageTitle) ?? false
        removalDelayMinutes = try c.decodeIfPresent(Int.self, forKey: .removalDelayMinutes) ?? 0
        pending = (try? c.decodeIfPresent([PendingChange].self, forKey: .pending)) ?? []
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(rules, forKey: .rules)
        try c.encode(allow, forKey: .allow)
        try c.encode(blockAction, forKey: .blockAction)
        try c.encode(checkPageTitle, forKey: .checkPageTitle)
        try c.encode(removalDelayMinutes, forKey: .removalDelayMinutes)
        try c.encode(pending, forKey: .pending)
        try c.encode(settingsVersion, forKey: .settingsVersion)
    }
}

// MARK: - Editing

extension BlockerConfig {
    var delay: TimeInterval { TimeInterval(max(0, removalDelayMinutes) * 60) }

    func pendingChange(_ kind: PendingChange.Kind, _ value: String) -> PendingChange? {
        pending.first { $0.kind == kind && $0.value == value }
    }

    func pendingChange(of kind: PendingChange.Kind) -> PendingChange? {
        pending.first { $0.kind == kind }
    }

    /// Applies queued changes whose time has come. Returns true if anything changed.
    @discardableResult
    mutating func applyDuePending(now: Date = Date()) -> Bool {
        let due = pending.filter { $0.effectiveAt <= now }.sorted { $0.effectiveAt < $1.effectiveAt }
        guard !due.isEmpty else { return false }
        pending.removeAll { $0.effectiveAt <= now }
        due.forEach { apply($0) }
        return true
    }

    private mutating func apply(_ change: PendingChange) {
        switch change.kind {
        case .removeWord:
            rules.removeAll { $0.word == change.value }
        case .addAllow:
            if !allow.contains(change.value) { allow.append(change.value) }
        case .setDelay:
            removalDelayMinutes = max(0, Int(change.value) ?? removalDelayMinutes)
        case .disableTitleCheck:
            checkPageTitle = false
        }
    }

    /// Weakening changes go through here: applied now when there is no delay, queued otherwise.
    private mutating func schedule(_ kind: PendingChange.Kind, _ value: String, now: Date) {
        let change = PendingChange(kind: kind, value: value, effectiveAt: now.addingTimeInterval(delay))
        guard delay > 0 else { apply(change); return }
        if kind == .setDelay || kind == .disableTitleCheck {
            pending.removeAll { $0.kind == kind } // only one of these can wait at a time
        } else if pendingChange(kind, value) != nil {
            return // already waiting; keep the earlier time
        }
        pending.append(change)
    }

    mutating func cancelPending(_ id: UUID) {
        pending.removeAll { $0.id == id }
    }

    /// Returns true when the input field can be cleared.
    @discardableResult
    mutating func addRule(_ raw: String, wholeWord: Bool) -> Bool {
        let word = SharedStore.normalize(raw)
        guard !word.isEmpty else { return false }
        // Re-adding a word that is waiting to be removed cancels the removal.
        let wasPending = pendingChange(.removeWord, word) != nil
        pending.removeAll { $0.kind == .removeWord && $0.value == word }
        guard !rules.contains(where: { $0.word == word }) else { return wasPending }
        rules.append(BlockRule(word: word, wholeWord: wholeWord))
        return true
    }

    mutating func removeRule(_ word: String, now: Date = Date()) {
        guard rules.contains(where: { $0.word == word }) else { return }
        schedule(.removeWord, word, now: now)
    }

    /// Returns true when the input field can be cleared.
    @discardableResult
    mutating func addAllow(_ raw: String, now: Date = Date()) -> Bool {
        let entry = SharedStore.normalizeAllow(raw)
        guard !entry.isEmpty, !allow.contains(entry) else { return false }
        schedule(.addAllow, entry, now: now)
        return true
    }

    /// Removing an exception makes blocking stricter, so it is immediate.
    mutating func removeAllow(_ entry: String) {
        allow.removeAll { $0 == entry }
    }

    mutating func setRemovalDelay(_ minutes: Int, now: Date = Date()) {
        let minutes = max(0, minutes)
        if minutes >= removalDelayMinutes {
            removalDelayMinutes = minutes
            pending.removeAll { $0.kind == .setDelay }
        } else {
            schedule(.setDelay, String(minutes), now: now)
        }
    }

    mutating func setCheckPageTitle(_ on: Bool, now: Date = Date()) {
        if on {
            checkPageTitle = true
            pending.removeAll { $0.kind == .disableTitleCheck }
        } else if checkPageTitle {
            schedule(.disableTitleCheck, "", now: now)
        }
    }

    /// The JSON-friendly dictionary sent to background.js.
    var extensionPayload: [String: Any] {
        [
            "version": 2,
            "rules": rules.map { ["word": $0.word, "wholeWord": $0.wholeWord] as [String: Any] },
            "allow": allow,
            "blockAction": blockAction.rawValue,
            "checkPageTitle": checkPageTitle,
            "keywords": rules.map { $0.word }, // for extension builds older than v2
        ]
    }
}

// MARK: - Storage

/// Reads/writes the config in the shared App Group UserDefaults.
/// Compiled into BOTH the host app and the Safari extension.
enum SharedStore {
    static let baseGroup = "group.com.keywordblocker.shared"
    static let configKey = "blockerConfig.v2"
    static let legacyKeywordsKey = "blockedKeywords"
    static let lastContactKey = "extensionLastContact"
    static let problemsKey = "extensionProblems"

    /// AltStore / SideStore rewrite the App Group id (they append the Team ID) when they
    /// re-sign with a free account, and publish the new id in the Info.plist key
    /// `ALTAppGroups`. We prefer that value and fall back to the plain id otherwise.
    static var groupIdentifier: String {
        if let groups = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] {
            if let match = groups.first(where: { $0.hasPrefix(baseGroup) }) { return match }
            if let first = groups.first { return first }
        }
        return baseGroup
    }

    /// False when the App Group container is not available (e.g. signing dropped the entitlement).
    static var isGroupAvailable: Bool {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupIdentifier) != nil
    }

    private static var defaults: UserDefaults {
        UserDefaults(suiteName: groupIdentifier) ?? .standard
    }

    /// Same rules as `normalize()` in matcher.js: compatibility-fold, lowercase,
    /// strip accents, collapse whitespace.
    static func normalize(_ raw: String) -> String {
        let decomposed = raw.precomposedStringWithCompatibilityMapping
            .lowercased()
            .decomposedStringWithCanonicalMapping
        let scalars = decomposed.unicodeScalars.filter { !(0x0300...0x036F).contains($0.value) }
        let stripped = String(String.UnicodeScalarView(scalars))
        return stripped
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
            .precomposedStringWithCanonicalMapping
    }

    /// Like `normalize`, plus strips a scheme, "www." / "*." and trailing slashes so
    /// "https://www.Example.com/" becomes "example.com". Same as `normalizeAllow()` in matcher.js.
    static func normalizeAllow(_ raw: String) -> String {
        var s = normalize(raw)
        for prefix in ["https://", "http://", "*.", "www."] where s.hasPrefix(prefix) {
            s.removeFirst(prefix.count)
        }
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// Loads the config, migrating the v1 word list if needed and applying any queued
    /// changes that are due (both the app and the extension call this).
    static func load() -> BlockerConfig {
        var config: BlockerConfig
        if let data = defaults.data(forKey: configKey),
           let decoded = try? JSONDecoder().decode(BlockerConfig.self, from: data) {
            config = decoded
        } else {
            config = BlockerConfig()
            for word in defaults.stringArray(forKey: legacyKeywordsKey) ?? [] {
                config.addRule(word, wholeWord: false)
            }
        }
        if config.applyDuePending() { save(config) }
        return config
    }

    // MARK: Extension status

    /// Written by the extension on every request so the app can show whether it is running
    /// and whether both sides really share the same storage.
    static func recordContact(problems: [String]) {
        defaults.set(Date(), forKey: lastContactKey)
        defaults.set(problems, forKey: problemsKey)
    }

    static var lastContact: Date? { defaults.object(forKey: lastContactKey) as? Date }
    static var problems: [String] { defaults.stringArray(forKey: problemsKey) ?? [] }

    static func save(_ config: BlockerConfig) {
        if let data = try? JSONEncoder().encode(config) {
            defaults.set(data, forKey: configKey)
        }
        defaults.set(config.rules.map { $0.word }, forKey: legacyKeywordsKey)
    }
}
