# Mobile plan: an Android build

Status: **PWA shipped, Capacitor not started.**

There is no login, no account and no server-side data. Everything the app knows
lives in `localStorage`, which is what makes it a good fit for a WebView wrapper:
the packaged app works with no network at all.

---

## Shipped: the PWA

An installed copy on the home screen already gets most of the way there.

- [x] `public/manifest.webmanifest` — name, colours, `display: standalone`
- [x] Icons: 192, 512, a maskable 512, and a 180 px `apple-touch-icon`
- [x] `public/sw.js` — precaches the shell and the current bundle, network-first
      for navigations, cache-first for hashed assets, offline fallback
- [x] Update prompt instead of a silent `skipWaiting()`
- [x] `viewport-fit=cover`, safe-area padding, 16 px fields, 44 px tap targets,
      `100dvh` layout, themed status bar, accent focus rings
- [x] One-thumb layout: a seven-day strip (or cycle strip) pinned under the header
      so switching days is a single tap, status buttons with icons instead of
      bare words, 44 px pills, and a pinned save bar in the editor

Verified in a production build with headless Chrome: the worker activates, the
shell and bundle are cached, and a reload with the network disabled still boots
and shows stored data.

---

## Phase M0 — make the build emit a static app

**This is the one real blocker, and it only matters for Capacitor.** Verified
against the current `npm run build`:

```
.vercel/output/static/       assets/, icons/, favicon.*, manifest, sw.js
.vercel/output/functions/    __server.func          (1.4 MB)
```

There is no `index.html`. The HTML is rendered by the server function on every
request. A browser installs fine — the service worker caches that HTML — but a
WebView has nothing to open.

The installed `@tanstack/start-plugin-core` supports `spa: { enabled: true, ... }`,
and it was tried: the option exists, but its prerender step expects a `dist/`
tree that the Nitro adapter never writes, so the build fails at
`dist/server/server.js`. Two ways forward:

- Configure `spa` and make prerendering work with Nitro, or
- Generate `index.html` from the built function in a small post-build script
  (call its `fetch` handler once and write the response to
  `.vercel/output/static/index.html`). This was prototyped; it returns a 4 KB
  shell that references the same hashed assets.

- [ ] Pick one approach and implement it.
- [ ] Confirm the produced `index.html` is served at `/` and that the app still
      boots.
- [ ] `npx tsc --noEmit`, `npx eslint .`, `npm run build` green.
- [ ] Commit alone: this changes how the deployment is served.

Acceptance: `index.html` exists in the static output, and the deployed site and
the PWA still work.

---

## Phase M1 — Capacitor

### Scaffold

```bash
npm i @capacitor/core
npm i -D @capacitor/cli @capacitor/android

npx cap init Presence app.presence.mobile --web-dir <static output dir> &&
npx cap add android

npm run build
npx cap sync android
npx cap open android      # Build → Build APK(s)
```

Or without the IDE: `cd android; .\gradlew assembleDebug`, which yields
`android/app/build/outputs/apk/debug/app-debug.apk`.

- [ ] Set `webDir` to whatever M0 produces. Copy the static directory somewhere
      stable first; do not point Capacitor at `.vercel/output`.
- [ ] Pin `applicationId` to `app.presence.mobile` in `android/app/build.gradle`.
- [ ] Bump version code every release, or installs are rejected.

### Fix what a WebView breaks

- [ ] **Backup export.** `DataSheet.backup()` uses `URL.createObjectURL` plus an
      `<a download>`, which Android WebViews ignore. Add
      `@capacitor/filesystem` + `@capacitor/share`: write
      `presence-YYYY-MM-DD.json` to the cache directory, then open the share
      sheet. Keep the browser path as a fallback.
- [ ] **Backup import.** `<input type="file">` usually opens the picker, but
      `@capacitor/file-picker` is more reliable on Android 13+. Test first.
- [ ] **Hardware back button** exits the app instead of closing a sheet. Add an
      `@capacitor/app` `backButton` listener that closes the open sheet first.
- [ ] **Service worker.** Capacitor serves from `https://localhost`, where
      workers do work, but the assets are local anyway; decide whether to keep
      the worker registered or skip it in the packaged build.
- [ ] **Status bar** colour via `@capacitor/status-bar`, re-applied when dark
      mode is toggled. The web build already keeps `theme-color` in sync.
- [ ] `android:allowBackup="true"` so a reinstall does not silently destroy
      attendance history.
- [ ] Test the schedule editor with the keyboard open — the date/time fields must
      stay visible.

### Release

- [ ] Generate a keystore, back it up somewhere durable, never commit it.
- [ ] Signed **AAB** for the Play Store (new listings need AAB, not APK).
- [ ] Signed APK for sideloading.
- [ ] Keep the keystore: losing it means the store listing can never be updated.

Acceptance: APK installs, works in airplane mode, exports a backup through the
share sheet, the back button closes sheets, and nothing sits under the notch.
