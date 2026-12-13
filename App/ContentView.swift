import Combine
import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var store: KeywordStore
    @State private var newWord = ""
    @State private var wholeWord = false
    @State private var newAllow = ""
    @FocusState private var focusedField: Field?

    private enum Field { case word, allow }

    /// Picks up delayed changes that became due while the app is open.
    private let refresh = Timer.publish(every: 15, on: .main, in: .common).autoconnect()

    private var config: BlockerConfig { store.config }

    var body: some View {
        NavigationView {
            List {
                if !SharedStore.isGroupAvailable {
                    Section {
                        Text("App Group not available. The Safari extension cannot read your list until the app is signed with the App Group entitlement (AltStore/SideStore does this).")
                            .font(.footnote)
                            .foregroundColor(.orange)
                    }
                }
                addWordSection
                blockedWordsSection
                allowSection
                settingsSection
                statusSection
                Section(header: Text("Setup")) {
                    Text("Settings → Safari → Extensions → Keyword Tab Killer → turn on and set “All Websites” to Allow. On iOS 18+: Settings → Apps → Safari → Extensions.")
                        .font(.footnote)
                        .foregroundColor(.secondary)
                }
            }
            .navigationTitle("Keyword Tab Killer")
            .toolbar { EditButton() }
        }
        .navigationViewStyle(.stack)
        .onReceive(refresh) { _ in store.reload() }
    }

    // MARK: Sections

    private var addWordSection: some View {
        Section(
            header: Text("Add blocked word"),
            footer: Text("Whole word only: “ass” blocks ass.com but not class or passport. Otherwise the word matches anywhere, so “casino” also blocks bestcasino.com.")
        ) {
            HStack {
                TextField("e.g. casino", text: $newWord)
                    .textInputAutocapitalization(.never)
                    .disableAutocorrection(true)
                    .submitLabel(.done)
                    .focused($focusedField, equals: .word)
                    .onSubmit(addWord)
                Button("Add", action: addWord)
                    .disabled(SharedStore.normalize(newWord).isEmpty)
            }
            Toggle("Whole word only", isOn: $wholeWord)
        }
    }

    private var blockedWordsSection: some View {
        Section(
            header: Text("Blocked words (\(config.rules.count))"),
            footer: Text(blockedFooter)
        ) {
            if config.rules.isEmpty {
                Text("No blocked words yet.").foregroundColor(.secondary)
            }
            ForEach(config.rules, id: \.word) { rule in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(rule.word)
                        Spacer()
                        Text(rule.wholeWord ? "whole word" : "contains")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                    if let pending = config.pendingChange(.removeWord, rule.word) {
                        pendingRow(Text("Removed in "), pending)
                    }
                }
            }
            .onDelete(perform: store.removeRules)
        }
    }

    private var allowSection: some View {
        Section(
            header: Text("Exceptions"),
            footer: Text("A site (e.g. wikipedia.org) is never blocked, including its subdomains. Any other entry is ignored while matching: allow “class” and a blocked “ass” no longer hits classes.com.")
        ) {
            HStack {
                TextField("site or phrase", text: $newAllow)
                    .textInputAutocapitalization(.never)
                    .disableAutocorrection(true)
                    .keyboardType(.URL)
                    .submitLabel(.done)
                    .focused($focusedField, equals: .allow)
                    .onSubmit(addAllow)
                Button("Add", action: addAllow)
                    .disabled(SharedStore.normalizeAllow(newAllow).isEmpty)
            }
            ForEach(config.allow, id: \.self) { entry in
                Text(entry)
            }
            .onDelete(perform: store.removeAllow)
            ForEach(config.pending.filter { $0.kind == .addAllow }) { pending in
                VStack(alignment: .leading, spacing: 4) {
                    Text(pending.value).foregroundColor(.secondary)
                    pendingRow(Text("Active in "), pending)
                }
            }
        }
    }

    private var settingsSection: some View {
        Section(header: Text("Settings"), footer: Text(settingsFooter)) {
            Picker("When a word matches", selection: Binding(
                get: { config.blockAction },
                set: { store.setBlockAction($0) }
            )) {
                Text("Show blocked page").tag(BlockAction.blockPage)
                Text("Close the tab").tag(BlockAction.closeTab)
            }

            Toggle("Also check page titles", isOn: Binding(
                get: { config.checkPageTitle },
                set: { store.setCheckPageTitle($0) }
            ))
            if let pending = config.pendingChange(of: .disableTitleCheck) {
                pendingRow(Text("Turns off in "), pending)
            }

            Picker("Removal delay", selection: Binding(
                get: { config.removalDelayMinutes },
                set: { store.setRemovalDelay($0) }
            )) {
                ForEach(KeywordStore.delayOptions, id: \.minutes) { option in
                    Text(option.label).tag(option.minutes)
                }
            }
            if let pending = config.pendingChange(of: .setDelay) {
                pendingRow(Text("Changes to \(KeywordStore.delayLabel(Int(pending.value) ?? 0)) in "), pending)
            }
        }
    }

    private var statusSection: some View {
        Section(
            header: Text("Extension status"),
            footer: Text("Updates when you open a page in Safari. If it never does, the extension is off, not allowed on websites, or can't reach the app's storage.")
        ) {
            if let date = store.lastContact {
                Text("Last contact: ") + Text(date, style: .relative) + Text(" ago")
            } else {
                Text("The extension has never contacted the app.").foregroundColor(.orange)
            }
            ForEach(Array(store.problems.enumerated()), id: \.offset) { item in
                Text(item.element).font(.caption).foregroundColor(.orange)
            }
        }
    }

    // MARK: Helpers

    private var blockedFooter: String {
        var text = "Matching ignores case, accents, + and %20, and treats - and _ as spaces."
        if config.removalDelayMinutes > 0 {
            text += " Removing a word takes effect after the \(KeywordStore.delayLabel(config.removalDelayMinutes).lowercased()) delay."
        }
        return text
    }

    private var settingsFooter: String {
        "The blocked page shows which word matched and lets you go back or close the tab. "
            + "Page titles catch pages whose address looks harmless. "
            + "With a removal delay, removing words, adding exceptions, turning off the title check "
            + "and shortening the delay only take effect after the delay."
    }

    private func pendingRow(_ prefix: Text, _ pending: PendingChange) -> some View {
        HStack {
            (prefix + Text(pending.effectiveAt, style: .relative))
                .font(.caption)
                .foregroundColor(.orange)
            Spacer()
            Button("Cancel") { store.cancelPending(pending.id) }
                .font(.caption)
                .buttonStyle(.borderless)
        }
    }

    private func addWord() {
        if store.addRule(newWord, wholeWord: wholeWord) { newWord = "" }
        focusedField = nil
    }

    private func addAllow() {
        if store.addAllow(newAllow) { newAllow = "" }
        focusedField = nil
    }
}
