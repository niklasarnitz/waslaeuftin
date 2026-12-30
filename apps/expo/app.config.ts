import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "wasläuft.in",
  slug: "waslauftin",
  scheme: "waslauftin",
  version: "1.1.0",
  orientation: "portrait",
  icon: "./assets/icon-light.png",
  runtimeVersion: {
    policy: "appVersion",
  },
  updates: {
    url: "https://u.expo.dev/6e8988f3-eb9e-4beb-a4ad-3465c7f6a278",
    fallbackToCacheTimeout: 0,
  },
  assetBundlePatterns: ["**/*"],
  locales: {
    de: "./locales/de.json",
    en: "./locales/en.json",
  },
  ios: {
    bundleIdentifier: "com.niklasarnitz.waslaeuft.in",
    supportsTablet: true,
    icon: {
      light: "./assets/icon-light.png",
      dark: "./assets/icon-dark.png",
    },
    infoPlist: {
      CFBundleDevelopmentRegion: "de",
      CFBundleLocalizations: ["de", "en"],
      // App uses only standard/exempt encryption (HTTPS) — skips the
      // export-compliance prompt on every App Store build/submit.
      ITSAppUsesNonExemptEncryption: false,
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyCollectedDataTypes: [
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeCrashData",
          NSPrivacyCollectedDataTypeLinked: false,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: [
            "NSPrivacyCollectedDataTypePurposeAppFunctionality",
          ],
        },
      ],
    },
  },
  android: {
    package: "com.niklasarnitz.waslaeuft.in",
    adaptiveIcon: {
      foregroundImage: "./assets/icon-light.png",
      backgroundColor: "#E7DEFB",
    },
  },
  extra: {
    eas: {
      projectId: "6e8988f3-eb9e-4beb-a4ad-3465c7f6a278",
    },
  },
  experiments: {
    tsconfigPaths: true,
    typedRoutes: true,
    reactCanary: true,
    reactCompiler: true,
  },
  plugins: [
    [
      "expo-build-properties",
      {
        ios: {
          // Apps built with the iOS 27 SDK crash at launch without this. SDK 58
          // has it built in, so remove it when upgrading.
          enableSceneSupport: true,
        },
        android: {
          // Google Play requires R8 optimization for apps with >10 MB of DEX.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
        },
      },
    ],
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    "expo-web-browser",
    [
      "expo-notifications",
      {
        color: "#1F104A",
      },
    ],
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "Um die Kinos in der Nähe zu finden, gib bitte der App Standort-Berechtigungen.",
      },
    ],
    [
      "expo-splash-screen",
      {
        backgroundColor: "#E4E4E7",
        image: "./assets/icon-light.png",
        dark: {
          backgroundColor: "#18181B",
          image: "./assets/icon-dark.png",
        },
      },
    ],
  ],
  owner: "niklasarnitz",
});
