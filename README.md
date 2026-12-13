# Keyword Tab Killer

iOS host app + Safari Web Extension (Manifest V3). Closes the active Safari tab (`browser.tabs.remove`)
as soon as its URL or search query contains a blocked word. Words are managed in the app and shared with
the extension through the App Group `group.com.keywordblocker.shared` via native messaging.

## Build (no Mac needed)
1. Push this repo to GitHub (branch `main`).
2. **Actions → Build IPA** runs automatically; download `KeywordBlocker-ipa` from the run's artifacts.
3. For a release: set the same version in `project.yml` (`MARKETING_VERSION`) and `Extension/Resources/manifest.json`,
   then push a matching tag such as `v1.1.3`. The IPA is attached to the GitHub Release and `docs/source.json` is updated.

## Install via AltStore / SideStore
1. Repo **Settings → Pages**: deploy from branch `main`, folder `/docs`.
2. If you fork the repo, change the URLs in `docs/source.json` to your own.
3. Open `https://david-toma.github.io/KeywordTabKiller/` on your iPhone and tap **Add to AltStore**.
4. Install **Keyword Tab Killer** from the source.

## Enable the extension
Settings → Safari → Extensions (iOS 18+: Settings → Apps → Safari → Extensions) → Keyword Tab Killer →
On → **All Websites: Allow**.

## Notes
- The word list has no maximum. Several words can be added at once, separated by commas.
- `background.js` is unchanged since v1.0.0. Run its tests with `node --test tests/*.test.js`.
- Free Apple IDs: the app + extension use 2 App IDs and must be refreshed every 7 days.
- `SharedStore.swift` reads the `ALTAppGroups` Info.plist key, because AltStore/SideStore rename the App Group when re-signing.
- The workflow uses `ldid` to embed entitlements into the unsigned binaries so the sideloading tool can see the App Group.
