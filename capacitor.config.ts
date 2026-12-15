import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.presence.attendance",
  appName: "Presence",
  webDir: "dist/client",
  server: {
    // Serve the bundled app over the local https://localhost origin; the
    // Capacitor WebView intercepts these requests, so no network is used.
    androidScheme: "https",
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
