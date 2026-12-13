# Keyword Tab Killer

iOS host app + Safari Web Extension (Manifest V3). As soon as a tab's address, search query or
(optionally) page title contains a blocked word, the tab is sent to a "Page blocked" screen or closed.
Words and settings are managed in the app and shared with the extension through the App Group
`group.com.keywordblocker.shared` via native messaging.

## Features
- **Two match modes per word.** *Contains* (default) matches anywhere, so `casino` blocks
  `bestcasino.com`. *Whole word only* ignores the word inside longer words, so `ass` blocks
  `ass.com` but not `class` or `passport`.
- **Forgiving matching.** Case, accents, `+`, `%20` and double URL-encoding are ignored; `-` and `_`
  count as spaces.
- **Exceptions.** A site (`wikipedia.org`) is never blocked, subdomains included. Any other entry
  is a phrase that is ignored while matching (allow `class` so a blocked `ass` skips `classes.com`).
- **Close or blocked page.** By default the tab is closed. A setting shows a "Page blocked" screen
  instead, with the matched word, *Go back* and *Close tab*.
- **Catches in-page navigation** (Google, YouTube, Reddit…) through `webNavigation` history events
  and a small content script, re-checks all open tabs when the list changes, and can check page titles.
- **Fast path.** In blocked-page mode, plain *contains* words are also installed as Safari blocking rules
  (`declarativeNetRequest`), which stop the page before it loads. Everything else is handled by the script.
- **Removal delay** (off / 10 min / 1 h / 24 h). With a delay, removing a word, adding an exception,
  turning off the title check and shortening the delay only take effect after the delay, and can be
  cancelled until then.

## Project layout
| Path | What it is |
| --- | --- |
| `App/` | SwiftUI host app (word list, exceptions, settings) |
| `Shared/SharedStore.swift` | Config model, delayed changes and App Group storage; compiled into app and extension |
| `Extension/SafariWebExtensionHandler.swift` | Answers the extension's native messages with the config |
| `Extension/Resources/matcher.js` | Pure matching logic (also used by the tests) |
| `Extension/Resources/background.js` | Listens to navigation, blocks tabs, syncs config, installs Safari rules |
| `Extension/Resources/content.js` | Reports URL/title changes inside a page |
| `Extension/Resources/blocked.*` | The "Page blocked" screen |
| `tests/` | Node tests for the matcher: `node --test tests/*.test.js` |
| `docs/` | GitHub Pages site and AltStore/SideStore source |

## Build (no Mac needed)
1. Push to GitHub. **Actions → Build IPA** runs the matcher tests, then builds the app; download
   `KeywordBlocker-ipa` from the run's artifacts.
2. For a release, bump `MARKETING_VERSION` in `project.yml` and `version` in
   `Extension/Resources/manifest.json` (the workflow fails if they differ), then
   `git tag v1.1.0 && git push origin v1.1.0`. The IPA is attached to the GitHub Release and
   `docs/source.json` on `main` is updated with the new version, date and size.

## Install via AltStore / SideStore
1. Repo **Settings → Pages**: deploy from branch `main`, folder `/docs`.
2. Open `https://david-toma.github.io/KeywordTabKiller/` on your iPhone and tap **Add to AltStore**
   (or SideStore). If you fork the repo, change the URLs in `docs/source.json` to your own.
3. Install **Keyword Tab Killer** from the source.

## Enable the extension
Settings → Safari → Extensions (iOS 18+: Settings → Apps → Safari → Extensions) → Keyword Tab Killer →
On → **All Websites: Allow**. Enable it for Private Browsing too if you want it there.

## Notes
- Free Apple IDs: the app + extension use 2 App IDs and must be refreshed every 7 days.
- `SharedStore.swift` reads the `ALTAppGroups` Info.plist key, because AltStore/SideStore rename the App Group when re-signing.
- The workflow uses `ldid` to embed entitlements into the unsigned binaries so the sideloading tool can see the App Group.
- Lists saved by v1.0 are migrated automatically (each word becomes a *contains* rule).
- The extension can't stop you from turning it off in Settings; the removal delay only covers changes made in the app.
