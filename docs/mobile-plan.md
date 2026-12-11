# Mobile plan: PWA first, Capacitor later

Status: **planned, not started.** Nothing in this document is implemented.

The order is deliberate. A PWA is a few hours and needs no Android toolchain,
and most of the work (manifest, icons, offline shell) is reused verbatim when the
Capacitor wrapper arrives. Capacitor comes second because it needs Android
Studio, a JDK and a signed keystore, and none of that is worth paying for until
the app installs and works offline from the browser.

---

## Phase M0 — make the build emit a static app

**This is the one real blocker.** Verified against the current `npm run build`:

```
.vercel/output/static/       assets/, favicon.ico, favicon.svg
.vercel/output/functions/    __server.func          (1.4 MB)
```

There is no `index.html`. The HTML is produced by the server function on every
request, so any wrapper — Capacitor's WebView or a phone with no network — gets
nothing to load.

TanStack Start's SPA mode fixes this. The installed version
(`@tanstack/start-plugin-core` 1.168.61) already exposes the option:

```ts
spa?: {
  enabled: boolean;
  maskPath: string;
  prerender: { enabled: boolean; outputPath: string; crawlLinks: boolean /* … */ };
}
```

- [ ] Enable SPA mode in `vite.config.ts` under `tanstackStart`.
- [ ] Confirm the build writes a static `index.html` (plus `_shell` if the
      version emits one).
- [ ] Confirm the deployed Vercel build still serves `/` correctly. With a
      pre-rendered shell the server function may become unnecessary; if so, the
      static output can be served directly, which also makes the deployment cheaper
      and simpler. Do not delete the server entry until the deployed app is
      verified.
- [ ] `npx tsc --noEmit`, `npx eslint .`, `npm run build` all green.
- [ ] Commit on its own, before any PWA files. This change affects the live
      deployment and should be easy to revert by itself.

Acceptance: `index.html` exists in the static output, and the Vercel URL still
renders the app.

---

## Phase M1 — PWA

Goal: installable to the home screen, works with the network off.

### Manifest

- [ ] `public/manifest.webmanifest`
  - `name: "Presence"`, `short_name: "Presence"`
  - `start_url: "/"`, `scope: "/"`, `display: "standalone"`
  - `theme_color`, `background_color` — the design tokens are `oklch()`; the
    manifest needs hex fallbacks, so pick the nearest hex for `--background`
    light and dark.
  - `orientation` left unset: the layout already works in portrait and landscape.

### Icons

- [ ] Export PNG icons from the existing `public/favicon.svg`:
      `192x192`, `512x512`, and a `512x512` **maskable** variant with the mark inset
      to roughly 80% so Android's circle crop does not clip it.
- [ ] Reference all three from the manifest with `purpose` set correctly.
- [ ] Add `<link rel="apple-touch-icon">` plus
      `<meta name="apple-mobile-web-app-capable" content="yes">` in
      `src/routes/__root.tsx` for iOS, which ignores most of the manifest.

### Service worker

Two options; prefer the hand-written one unless the build proves awkward.

- [ ] Hand-written `public/sw.js` (~80 lines):
  - `install`: precache `/`, the hashed JS/CSS, both favicons, the manifest.
  - `activate`: delete caches from previous versions, `clients.claim()`.
  - `fetch`: cache-first for `/assets/*` (hashed, immutable), network-first
    with a cache fallback for navigations, bypass everything else.
  - No caching of `/api/*` — there is no API today, and caching one later would
    be a correctness bug.
- [ ] Register it from the client only (the app is client-rendered, but guard on
      `import.meta.env.PROD` so dev does not fight a stale worker).
- [ ] Add an update path: on `waiting` worker, show a toast with "Reload". A
      silent `skipWaiting()` can serve a half-updated bundle from cache.

Alternative: `vite-plugin-pwa` with Workbox. More features (precache
manifest, update prompts) but it assumes it owns the build output, which is a
risk with TanStack Start's plugin stack. Only switch if the hand-written worker
turns into a maintenance problem.

### Verify

- [ ] Lighthouse → installable, no PWA errors.
- [ ] Chrome on Android → "Add to Home screen" installs, opens standalone, no
      URL bar.
- [ ] Airplane mode after first load: the app opens, existing data is present,
      attendance can be marked.
- [ ] Hard reload after a deploy picks up the new bundle (no stale cache loop).
- [ ] Export still produces a file in the browser build (it does today).

Acceptance: installable from Chrome, opens offline, data intact across a
service-worker update.

---

## Phase M2 — Capacitor

Only worth starting once M1 is verified.

### Scaffold

```bash
npm i @capacitor/core
npm i -D @capacitor/cli @capacitor/android

npx cap init Presence app.presence.mobile --web-dir <static output dir> && \
npx cap add android

npm run build
npx cap sync android
npx cap open android      # Build → Build APK(s)
```

Or without the IDE: `cd android; .\gradlew assembleDebug`, which yields
`android/app/build/outputs/apk/debug/app-debug.apk`.

- [ ] Set `webDir` to whatever M0 produces; do not point it at
      `.vercel/output/static` if a cleaner static directory exists.
- [ ] Pin `android/app/build.gradle` `applicationId` to `app.presence.mobile`.
- [ ] Version code/name strategy: bump on every release, or updates are rejected.

### Fix what a WebView breaks

- [ ] **Backup export.** `DataSheet.backup()` uses `URL.createObjectURL` plus an
      `<a download>`, which Android WebViews ignore. Add
      `@capacitor/filesystem` + `@capacitor/share`: write
      `presence-YYYY-MM-DD.json` to the cache directory, then open the share sheet.
      Keep the browser path as a fallback so the PWA is unaffected.
- [ ] **Backup import.** `<input type="file">` usually opens the picker, but
      `@capacitor/file-picker` is more reliable on Android 13+. Test before
      changing anything.
- [ ] **Hardware back button** currently closes the app. Register an
      `@capacitor/app` `backButton` listener that closes an open sheet first, and
      only exits when nothing is open.
- [ ] **Safe areas.** The sticky header and the fixed "Mark all" bar need
      `viewport-fit=cover` on the meta viewport and
      `padding: env(safe-area-inset-*)`, or the notch and gesture bar overlap them.
- [ ] **Status bar** colour: `@capacitor/status-bar` to match the theme, and
      re-apply when dark mode is toggled.
- [ ] `android:allowBackup="true"` in the manifest so reinstalls do not silently
      destroy attendance history.
- [ ] Test keyboard behaviour on the schedule editor — the time and text inputs
      must stay visible when the keyboard opens.

### Release

- [ ] Generate a keystore, back it up somewhere durable, never commit it.
- [ ] Signed **AAB** for the Play Store (new listings need AAB, not APK).
- [ ] Signed APK for sideloading.
- [ ] Keep the keystore: losing it means the store listing can never be updated.

Acceptance: APK installs, works in airplane mode, exports a backup through the
share sheet, back button closes sheets, no content under the notch.

---

## Phase M3 — only if sync comes back

The parked code in [`../attic/sync-server/`](../attic/sync-server/README.md)
assumes same-origin `/api/...` calls and an `HttpOnly` session cookie. A
packaged app breaks both assumptions:

- The WebView origin is `https://localhost` (Android) or `capacitor://localhost`
  (iOS), so `fetch("/api/...")` hits nothing. Every call needs an absolute base
  URL.
- A cookie set by `https://your-domain` is **cross-site** from the WebView.
  Third-party cookies are blocked by default in modern WebViews, so the session
  cookie will not be sent, and `SameSite=None; Secure` will not save it.
- Consequence: the Capacitor build should use an `Authorization: Bearer`
  header instead of a cookie, or the sync client needs two transports. Decide
  this before writing the client half, not after.

- [ ] Pick a domain for the API and make the base URL configurable at build time.
- [ ] Add CORS headers for the WebView origin to every endpoint.
- [ ] Switch the mobile session transport to a bearer token.
- [ ] Re-run the `docs/api-contract.md` review with that change in mind.

---

## Order of work

1. M0 — static SPA build. Verify the deployed site first.
2. M1 — manifest, icons, service worker, offline test on a real phone.
3. M2 — Capacitor, native fixes, signing.
4. M3 — only when sync is unparked.
