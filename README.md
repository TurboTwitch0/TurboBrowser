# TurboBrowser

[Open TurboBrowser](https://turbobrowserv2.vercel.app/). Search a bundled catalog of 120 handpicked websites, explore Wikipedia’s daily picks, and read short guides and classics inside the app. Search runs on your device. TurboBrowser has no account system, ad scripts, or search provider integration.

## Get around

- **Search:** Enter a topic, title, or URL. `/` brings you back to the search box. `Ctrl+K` / `Cmd+K` opens **Quick launch** for sites, shortcuts, and actions. Use arrow keys and Enter to choose. Use **Filter sites** to search within a topic or your saved sites. Searches stay in the current tab and out of the address bar.
- **Open a website:** The address dialog shows the full destination before opening a new tab. Visit, copy a link with common tracking parameters removed, or add it to your launchpad. Catalog previews also show related sites when they share a specific topic.
- **Save a site:** Keep a catalog site in **Saved sites** and sort by recently saved, name, or topic. Open **Reading list** to find saved Wikipedia picks. Your existing shortcuts and reading list are preserved.
- **Read here:** Search or filter the 10 bundled Reader pieces, and change the text size in the reading dialog. Each built-in piece has attribution and a source link. Use **Import article** for a saved HTML or text file up to 2 MB. Mozilla Readability extracts the article from HTML on your device. The imported text stays in the current tab until you reload or close it.
- **Move your saves:** Import or export a JSON backup in **Privacy and backups**. It includes catalog site IDs plus shortcut and reading-list addresses. Imports merge into your existing collections and accept older backups.
- **Use offline:** After the app prepares its offline copy, you can reopen the catalog and Reader without a connection. A stalled page request can fall back to the saved copy after about 2.5 seconds. Previously downloaded daily picks may still be available. External destinations require a connection.

## Privacy

The default page only loads from its own host. Wikipedia thumbnails are optional. Enabling them connects directly to Wikimedia, with common UTM parameters removed and the referrer withheld. Visiting a website shares your connection with that site, which can use its own trackers. TurboBrowser does not keep a search or browsing history. Your browser can keep its own history of the sites you visit. The host can process access logs for the app’s public files.

Shortcuts, catalog bookmarks, reading-list entries, and your thumbnail setting stay in browser storage. When collection storage is unavailable, edits work for the current visit. Cooperating tabs use Web Locks where supported to apply changes to the latest saved state. Browser storage may be cleared by the user or evicted by the browser. Export keeps a portable copy.

If a saved collection contains unreadable JSON, TurboBrowser keeps that original storage value for recovery and switches that collection to changes for the current visit. A new edit will not replace the damaged value automatically. The affected shortcut or saved view explains the temporary state. Backups include the entries currently available in this tab. Reload after repairing the browser storage to read the repaired collection.

## Run and check locally

Serve the repository root over HTTP. The checked-in browser modules keep routine hosting and local use static. No API keys are required.

```sh
python3 -m http.server 8000
node --test tests/*.test.mjs
node --check app.js
```

Catalog search uses Orama. Quick launch uses cmdk and its bundled React runtime. Reader imports use Mozilla Readability. To regenerate the three browser modules after changing their source or dependencies, run `npm ci` and `npm run build:vendor`. The [third-party notices](vendor/THIRD-PARTY-NOTICES.txt) list the bundled packages and licenses.

Optional browser regressions use Playwright and Chromium. Set `CHROMIUM_PATH` to select the executable.

```sh
node scripts/browser-integrations-check.cjs
TURBO_TEST_URL=http://127.0.0.1:8000/ node scripts/catalog-browser-check.cjs
TURBO_TEST_URL=http://127.0.0.1:8000/ node scripts/collection-recovery-check.cjs
TURBO_TEST_URL=http://127.0.0.1:8000/ node scripts/reading-navigation-check.cjs
TURBO_TEST_URL=http://127.0.0.1:8000/ node scripts/shortcut-focus-check.cjs
```

The service worker caches a list of public static resources and the last valid daily feed. It leaves search text, personal collections, and third-party requests out of the cache. Update the shell version in `service-worker.js` when changing assets included in the offline copy.

## Daily content and publishing

GitHub Actions refreshes `daily-content.json` at 12:23 UTC and when the updater changes. The workflow runs feed tests first. A failed refresh leaves the previous feed in place. The updater uses Wikipedia’s English featured feed, with accurately labeled news or history entries when fewer most-read entries are available. Refresh manually with `node scripts/update-daily-content.mjs`.

GitHub `main` deploys through the existing Vercel connections. The production link is https://turbobrowserv2.vercel.app/. Verify the `turbobrowserv2` commit status and the live page after shipping a change.
