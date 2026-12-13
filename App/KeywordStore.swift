import Foundation

final class KeywordStore: ObservableObject {
    @Published private(set) var keywords: [String] = []

    init() { reload() }

    func reload() {
        keywords = SharedStore.load()
    }

    /// Adds one word, or several separated by commas or line breaks. There is no maximum.
    /// Returns false when nothing new was added.
    @discardableResult
    func add(_ raw: String) -> Bool {
        var updated = keywords
        for part in raw.components(separatedBy: CharacterSet(charactersIn: ",\n\r")) {
            let word = SharedStore.normalize(part)
            if !word.isEmpty, !updated.contains(word) { updated.append(word) }
        }
        guard updated.count > keywords.count else { return false }
        keywords = updated
        SharedStore.save(keywords)
        return true
    }

    func remove(at offsets: IndexSet) {
        keywords.remove(atOffsets: offsets)
        SharedStore.save(keywords)
    }
}
