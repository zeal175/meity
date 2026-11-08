import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.athletevision.app",
  appName: "AthleteVision",
  webDir: "out",
  android: {
    allowMixedContent: false,
  },
  server: {
    androidScheme: "https",
    iosScheme: "https",
  },
  plugins: {
    SystemBars: {
      // The app starts in its dark theme whatever the phone's setting, so the bars start with light
      // icons; lib/native.ts switches them for sunlight mode. The page uses viewport-fit=cover.
      style: "DARK",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
