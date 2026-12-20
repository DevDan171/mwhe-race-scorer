import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.midwesthardenduro.station",
  appName: "MWHE Station",
  webDir: "dist",
  android: {
    // Allow https://localhost WebView to call the plain http:// laptop hub on the travel router.
    allowMixedContent: true,
  },
  server: {
    androidScheme: "https",
    // The laptop hub on the travel router is http://, not https.
    cleartext: true,
  },
};

export default config;
