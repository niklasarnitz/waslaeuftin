import assert from "node:assert/strict";
import React from "react";
import { mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";

const storage = new Map([
  [
    "waslaeuftin_settings",
    JSON.stringify({
      state: { searchRadiusKm: 50, sortBy: "name", lastViewMode: "favorites" },
      version: 0,
    }),
  ],
]);
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
mock.module("expo-sqlite/localStorage/install", () => ({}));
// Render the current native store snapshot, not Zustand's SSR initial snapshot.
mock.module("zustand", () => ({
  create: () => (initializer) => {
    const store = createStore(initializer);
    return Object.assign((select) => select(store.getState()), store);
  },
}));
const pickers = [];
const native = ({ children, label, title }) =>
  React.createElement("div", null, label, title, children);
const picker = (props) => {
  pickers.push(props);
  return native(props);
};
mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  ActivityIndicator: native,
  FlatList: ({ ListHeaderComponent, ListEmptyComponent }) =>
    React.createElement("div", null, ListHeaderComponent, ListEmptyComponent),
  Modal: native,
  Pressable: native,
  RefreshControl: native,
  Platform: { OS: "ios" },
  Text: native,
  View: native,
  useColorScheme: () => "light",
}));
mock.module("expo-haptics", () => ({ selectionAsync() {} }));
mock.module("@expo/ui", () => ({
  Button: native,
  Text: native,
  Host: native,
  Picker: Object.assign(picker, { Item: native }),
  FieldGroup: Object.assign(native, { Section: native, SectionFooter: native }),
}));
mock.module("@expo/ui/swift-ui/modifiers", () => ({
  buttonStyle() {},
  controlSize() {},
}));
mock.module("@waslaeuftin/expo/utils/open-url", () => ({
  openExternalUrl() {},
}));
mock.module("@waslaeuftin/expo/utils/theme", () => ({
  usePrimaryColor: () => "#000",
}));
let focusEffect;
mock.module("expo-router", () => ({
  useRouter: () => ({ push() {} }),
  useFocusEffect: (effect) => {
    focusEffect = effect;
  },
}));
mock.module("@waslaeuftin/expo/components/app-icon", () => ({
  AppIcon: () => null,
}));
mock.module("@waslaeuftin/expo/components/movie-poster", () => ({
  MoviePoster: () => null,
}));
mock.module("@waslaeuftin/expo/components/showing-time-pill", () => ({
  ShowingTimePill: () => null,
}));

const { resolveEnglish, getEnglish, useSettingsStore } =
  await import("../src/utils/settings.ts");
assert.equal(useSettingsStore.getState().language, "system");
assert.equal(useSettingsStore.getState().upcomingCountry, "auto");
assert.equal(useSettingsStore.getState().searchRadiusKm, 50);
assert.equal(useSettingsStore.getState().sortBy, "name");
assert.equal(useSettingsStore.getState().lastViewMode, "favorites");
for (const locale of ["en", "en-GB", "en-US", "EN_au"]) {
  assert.equal(resolveEnglish("system", locale), true);
  assert.equal(resolveEnglish("de", locale), false);
}
for (const locale of ["de-DE", "de-AT", "fr-FR", "ja-JP", "", "eng"]) {
  assert.equal(resolveEnglish("system", locale), false);
  assert.equal(resolveEnglish("en", locale), true);
}
const { SettingsModal } = await import("../src/components/settings-modal.tsx");
for (const language of ["de", "en", "system"]) {
  useSettingsStore.getState().setLanguage(language);
  assert.equal(
    JSON.parse(storage.get("waslaeuftin_settings")).state.language,
    language,
  );
  await useSettingsStore.persist.rehydrate();
  assert.equal(useSettingsStore.getState().language, language);
  assert.equal(useSettingsStore.getState().searchRadiusKm, 50);
  assert.equal(useSettingsStore.getState().sortBy, "name");
}
for (const country of ["DE", "AT", "GB", "IE", "IT", "DK", "auto"]) {
  useSettingsStore.getState().setUpcomingCountry(country);
  assert.equal(
    JSON.parse(storage.get("waslaeuftin_settings")).state.upcomingCountry,
    country,
  );
  const saved = storage.get("waslaeuftin_settings");
  useSettingsStore
    .getState()
    .setUpcomingCountry(country === "auto" ? "DE" : "auto");
  storage.set("waslaeuftin_settings", saved);
  await useSettingsStore.persist.rehydrate();
  assert.equal(useSettingsStore.getState().upcomingCountry, country);
  useSettingsStore.getState().setLanguage("en");
  assert.equal(useSettingsStore.getState().upcomingCountry, country);
  assert.equal(useSettingsStore.getState().searchRadiusKm, 50);
  assert.equal(useSettingsStore.getState().sortBy, "name");
  assert.equal(useSettingsStore.getState().lastViewMode, "favorites");
}
useSettingsStore.getState().setLanguage("en");
assert.equal(getEnglish(), true);
let html = renderToStaticMarkup(
  React.createElement(SettingsModal, { visible: true, onClose() {} }),
);
for (const text of [
  "Settings",
  "Done",
  "Language",
  "System",
  "Deutsch",
  "English",
  "Up Next country",
  "Automatic",
  "Germany",
  "Austria",
  "United Kingdom",
  "Ireland",
  "Italy",
  "Denmark",
  "Automatic uses your location, time zone or device region.",
  "Search radius",
  "Privacy policy",
])
  assert.ok(html.includes(text), text);
assert.ok(!html.includes("Einstellungen"));
const countryPicker = pickers.find((props) => props.selectedValue === "auto");
assert.ok(countryPicker);
assert.deepEqual(
  React.Children.toArray(countryPicker.children).map(
    (item) => item.props.value,
  ),
  ["auto", "DE", "AT", "GB", "IE", "IT", "DK"],
);
countryPicker.onValueChange("GB");
assert.equal(useSettingsStore.getState().upcomingCountry, "GB");
assert.equal(useSettingsStore.getState().language, "en");
useSettingsStore.getState().setLanguage("de");
assert.equal(getEnglish(), false);
html = renderToStaticMarkup(
  React.createElement(SettingsModal, { visible: true, onClose() {} }),
);
for (const text of [
  "Einstellungen",
  "Fertig",
  "Sprache",
  "Systemsprache",
  "Land für Demnächst",
  "Automatisch",
  "Deutschland",
  "Österreich",
  "Vereinigtes Königreich",
  "Italien",
  "Dänemark",
  "Automatisch verwendet deinen Standort, deine Zeitzone oder deine Geräteregion.",
  "Suchradius",
  "Datenschutzerklärung",
])
  assert.ok(html.includes(text), text);
assert.ok(!html.includes("Privacy policy"));
assert.equal(pickers.at(-2).selectedValue, "GB");
const { MovieCard } = await import("../src/components/movie-card.tsx");
for (const language of ["de", "en"]) {
  useSettingsStore.getState().setLanguage(language);
  for (const timeZone of [
    "Europe/London",
    "Europe/Dublin",
    "Europe/Berlin",
    "Europe/Rome",
    "Europe/Copenhagen",
  ]) {
    const london = timeZone === "Europe/London" || timeZone === "Europe/Dublin";
    const certification = london ? "12A" : "12";
    html = renderToStaticMarkup(
      React.createElement(MovieCard, {
        movie: {
          movieId: 1,
          name: "Test film",
          coverUrl: null,
          tmdbMetadata: {
            certification,
            voteAverage: 7.5,
          },
          providerMetadata:
            timeZone === "Europe/Berlin" ? undefined : { certification },
          cinemas: [
            {
              cinema: {
                id: 1,
                name: "Test cinema",
                slug: "test",
                distanceKm: 1.5,
              },
              showings: [{ id: 1, dateTime: "2026-12-26T23:30:00Z", timeZone }],
            },
          ],
          showingsCount: 1,
        },
      }),
    );
    assert.equal(html.includes("FSK 12"), timeZone === "Europe/Berlin");
    assert.equal(html.includes("Vorstellung"), language === "de");
    assert.equal(html.includes("showing"), language === "en");
    assert.ok(html.includes(language === "en" ? "7.5" : "7,5"));
    assert.ok(html.includes(language === "en" ? "1.5 km" : "1,5 km"));
    assert.ok(
      html.includes(
        language === "en"
          ? london
            ? "Saturday, 26 December 2026"
            : "Sunday, 27 December 2026"
          : london
            ? "Samstag, 26. Dezember 2026"
            : "Sonntag, 27. Dezember 2026",
      ),
    );
  }
}
let permissionReads = 0;
let upcomingInput;
let upcomingOptions;
mock.module("expo-location", () => ({
  getForegroundPermissionsAsync: async () => {
    permissionReads++;
    return { granted: false };
  },
}));
mock.module("@waslaeuftin/expo/utils/analytics", () => ({
  useTrackMobileScreen() {},
}));
mock.module("@waslaeuftin/expo/utils/refresh", () => ({
  useRefresh: () => ({ refreshing: false, onRefresh() {} }),
}));
mock.module("@waslaeuftin/expo/utils/api", () => ({
  trpc: {
    devices: {
      getUpcomingMovies: {
        queryOptions: (input, options) => {
          upcomingInput = input;
          upcomingOptions = options;
          return {};
        },
      },
    },
  },
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({ data: [] }),
}));
mock.module("@waslaeuftin/expo/utils/use-reminders", () => ({
  useReminders: () => ({ profile: { names: [] } }),
}));
mock.module("@waslaeuftin/expo/components/reminder-status", () => ({
  ReminderStatus: () => null,
}));
mock.module("@waslaeuftin/expo/components/upcoming-movie-card", () => ({
  UpcomingMovieCard: () => null,
}));
const { default: UpcomingScreen } =
  await import("../src/app/(upcoming)/index.tsx");
for (const language of ["de", "en"]) {
  useSettingsStore.getState().setLanguage(language);
  for (const country of ["DE", "AT", "GB", "IE", "IT", "DK", "auto"]) {
    useSettingsStore.getState().setUpcomingCountry(country);
    const pickerCount = pickers.length;
    renderToStaticMarkup(React.createElement(UpcomingScreen));
    assert.equal(
      pickers.length,
      pickerCount,
      "Up Next no longer contains a picker",
    );
    assert.deepEqual(upcomingInput, {
      region: country === "auto" ? undefined : country,
      language,
    });
    assert.equal(upcomingOptions.enabled, country !== "auto");
    const previousReads = permissionReads;
    const cleanup = focusEffect();
    assert.equal(permissionReads - previousReads, country === "auto" ? 1 : 0);
    cleanup?.();
  }
}
process.stdout.write(
  "Language resolution, persisted settings migration and bilingual settings checks passed.\n",
);
