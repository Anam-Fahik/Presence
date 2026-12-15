import { Capacitor } from "@capacitor/core";
import { toast } from "sonner";

export const THEME_COLORS = { light: "#fafafb", dark: "#14161f" };

/** True inside the Android/iOS Capacitor shell, false in a browser/PWA. */
export function isNativeApp() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Keeps the status-bar colour in step with the in-app theme. */
export function applyThemeColor(dark: boolean) {
  const content = dark ? THEME_COLORS.dark : THEME_COLORS.light;
  const metas = document.querySelectorAll('meta[name="theme-color"]');

  if (metas.length === 0) {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    meta.setAttribute("content", content);
    document.head.appendChild(meta);
  } else {
    // The boot script can add one before React renders its own, so keep only the
    // first and drop duplicates instead of leaving conflicting colours behind.
    metas.forEach((meta, index) => {
      if (index === 0) meta.setAttribute("content", content);
      else meta.remove();
    });
  }

  if (isNativeApp()) void syncNativeChrome(dark);
}

async function syncNativeChrome(dark: boolean) {
  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    // Style.Dark means light icons for a dark background, and vice versa.
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    if (Capacitor.getPlatform() === "android") {
      await StatusBar.setOverlaysWebView({ overlay: false });
      await StatusBar.setBackgroundColor({ color: dark ? THEME_COLORS.dark : THEME_COLORS.light });
    }
  } catch {
    // Status bar theming is cosmetic; the app works without it.
  }
}

/**
 * Registers the offline worker and offers a reload when a newer one is waiting.
 *
 * Reloading is deliberately manual: swapping the worker in while the old page is
 * still running can serve a half-updated bundle, which looks like data loss.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  // The APK bundles every asset inside the app, so a service worker would only
  // add a second cache layer (and update toasts) on top of the packaged files.
  if (isNativeApp()) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // First install also fires this, via clients.claim(), and reloading then is
    // pointless - there is nothing newer to show.
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  const offerUpdate = (registration: ServiceWorkerRegistration) => {
    if (!registration.waiting || !navigator.serviceWorker.controller) return;
    toast("Update ready", {
      description: "Reload to get the newest version.",
      duration: Infinity,
      action: {
        label: "Reload",
        onClick: () => registration.waiting?.postMessage("SKIP_WAITING"),
      },
    });
  };

  // Register straight away. Waiting for `load` silently skips registration when
  // hydration finishes after the event has already fired.
  void navigator.serviceWorker
    .register("/sw.js")
    .then((registration) => {
      offerUpdate(registration);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed") offerUpdate(registration);
        });
      });
    })
    .catch(() => {
      // No offline support this session; the app still works online.
    });
}
