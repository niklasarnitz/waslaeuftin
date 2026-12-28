import assert from "node:assert/strict";
import React from "react";
import { mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const calls = [];
const alerts = [];
const mutations = [];
let english = false;
let params = { movieName: "Film", tmdbMovieId: "123" };
let programme = [];
const profile = {
  cinemaIds: [1, 2],
  favoriteCinemaIds: [2, 3],
  names: ["A", "B", "C"],
  isLoading: false,
  isError: false,
  syncPending: false,
  syncError: false,
  retry() {},
};
const native = ({ children }) => React.createElement("div", null, children);
mock.module("react-native", () => ({
  View: native,
  Text: native,
  Pressable: native,
  ScrollView: native,
  ActivityIndicator: () => null,
  RefreshControl: () => null,
  AppState: { addEventListener: () => ({ remove() {} }) },
  Alert: { alert: (...args) => alerts.push(args) },
}));
mock.module("expo-router", () => ({
  useLocalSearchParams: () => params,
  useNavigation: () => ({ setOptions() {} }),
  useRouter: () => ({ push() {}, navigate() {} }),
}));
const queryOptions = (path) => (input, options) => {
  calls.push({ path, input, options });
  return { path };
};
mock.module("@waslaeuftin/expo/utils/api", () => ({
  trpc: {
    cinemas: {
      getCinemaBySlug: { queryOptions: queryOptions("target") },
      getFavoriteMovies: { queryOptions: queryOptions("context") },
    },
    devices: {
      getReminders: {
        queryOptions: queryOptions("reminders"),
        queryFilter: () => ({}),
      },
      addReminder: {
        mutationOptions: (options) => ({ ...options, operation: "add" }),
      },
      removeReminder: {
        mutationOptions: (options) => ({ ...options, operation: "remove" }),
      },
      reportNearbyCinemas: {
        mutate: () => {
          throw new Error("Only root may write the cinema profile");
        },
      },
    },
  },
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: ({ path }) => ({
    data: path === "context" ? programme : path === "reminders" ? [] : null,
    isLoading: false,
    isPending: false,
    isError: false,
    isFetching: false,
    isFetchedAfterMount: true,
    refetch() {},
  }),
  useMutation: (options) => {
    assert.equal(
      options.onMutate,
      undefined,
      "Reminder mutations must not write profiles",
    );
    return {
      isPending: false,
      isError: false,
      mutate: (input) =>
        mutations.push({ operation: options.operation, input }),
    };
  },
  useQueryClient: () => ({ invalidateQueries() {} }),
}));
mock.module("@waslaeuftin/expo/utils/reminder-cinemas", () => ({
  useReminderCinemas: () => profile,
}));
mock.module("@waslaeuftin/expo/utils/device", () => ({
  useDeviceStore: (select) => select({ deviceId: "fixture-device" }),
}));
mock.module("@waslaeuftin/expo/utils/analytics", () => ({
  trackMobileEvent() {},
  useTrackMobileScreen() {},
}));
mock.module("@waslaeuftin/expo/utils/refresh", () => ({
  useRefresh: () => ({ refreshing: false, onRefresh() {} }),
}));
mock.module("@waslaeuftin/expo/utils/settings", () => ({
  useEnglish: () => english,
}));
mock.module("@waslaeuftin/expo/utils/theme", () => ({
  usePrimaryColor: () => "#000",
}));
mock.module("@waslaeuftin/expo/utils/open-url", () => ({
  openExternalUrl() {},
}));
mock.module("@waslaeuftin/expo/components/app-icon", () => ({
  AppIcon: () => null,
}));
mock.module("@waslaeuftin/expo/components/movie-poster", () => ({
  MoviePoster: () => null,
}));
mock.module("@waslaeuftin/expo/components/cinema-showings-card", () => ({
  CinemaShowingsCard: ({ showings }) =>
    React.createElement(
      "div",
      null,
      showings.map((showing) => String(showing.dateTime)).join(","),
    ),
}));

const { default: MovieDetail } =
  await import("../src/app/(home,search,reminders,upcoming)/movie/[movieName].tsx");
renderToStaticMarkup(React.createElement(MovieDetail));
assert.deepEqual(calls.findLast((call) => call.path === "context").input, {
  cinemaIds: [1, 2, 3],
  date: undefined,
  keepDayMetadata: false,
  tmdbMovieId: 123,
});

params = {
  movieName: "Film",
  tmdbMovieId: "123",
  cinemaId: "42",
  cinemaSlug: "mitte",
  date: "2099-12-27",
};
renderToStaticMarkup(React.createElement(MovieDetail));
const target = calls.findLast((call) => call.path === "target");
assert.equal(target.input.cinemaId, 42);
assert.equal(target.input.date.toISOString(), "2099-12-27T12:00:00.000Z");
assert.equal(target.options.enabled, true);

const snapshot = {
  movieId: 12,
  name: "Film",
  coverUrl: null,
  showingsCount: 1,
  tmdbMetadata: { tmdbId: 123 },
  cinemas: [
    {
      cinema: { id: 1, slug: "mitte", name: "A" },
      showings: [{ id: 9, dateTime: "2099-12-26T19:00:00Z" }],
    },
  ],
};
params = { movieName: "Film", movie: JSON.stringify(snapshot) };
programme = [
  {
    ...snapshot,
    cinemas: [
      {
        ...snapshot.cinemas[0],
        showings: [{ id: 9, dateTime: "2099-12-26T21:00:00Z" }],
      },
    ],
  },
];
let html = renderToStaticMarkup(React.createElement(MovieDetail));
assert.ok(html.includes("2099-12-26T21:00:00Z"));
assert.ok(!html.includes("2099-12-26T19:00:00Z"));
assert.equal(
  calls.findLast((call) => call.path === "context").input.date.toISOString(),
  "2099-12-26T12:00:00.000Z",
);
programme[0].cinemas[0].showings[0].dateTime = "2099-12-26T22:00:00Z";
html = renderToStaticMarkup(React.createElement(MovieDetail));
assert.ok(html.includes("2099-12-26T22:00:00Z"));
assert.ok(!html.includes("2099-12-26T21:00:00Z"));
assert.equal(
  calls.findLast((call) => call.path === "context").input.keepDayMetadata,
  true,
);
programme[0].cinemas[0].showings[0].dateTime = "2000-12-26T22:00:00Z";
html = renderToStaticMarkup(React.createElement(MovieDetail));
assert.ok(html.includes("Keine kommenden Vorstellungen"));
assert.ok(!html.includes("2000-12-26T22:00:00Z"));

const { useReminders } = await import("../src/utils/use-reminders.ts");
let controls;
function ReminderHarness() {
  controls = useReminders();
  return null;
}
const movie = { tmdbMovieId: 123, title: "Film", posterPath: null };
profile.syncPending = true;
renderToStaticMarkup(React.createElement(ReminderHarness));
controls.toggle(movie);
assert.ok(alerts.at(-1)[1].includes("gerade gespeichert"));
assert.equal(mutations.length, 0);
profile.syncPending = false;
profile.syncError = true;
renderToStaticMarkup(React.createElement(ReminderHarness));
controls.toggle(movie);
assert.ok(alerts.at(-1)[1].includes("nicht gespeichert"));
assert.equal(mutations.length, 0);
profile.syncError = false;
renderToStaticMarkup(React.createElement(ReminderHarness));
controls.toggle(movie);
assert.equal(alerts.at(-1)[0], "Diese Kinos beobachten");
alerts
  .at(-1)[2]
  .find((button) => button.onPress)
  ?.onPress();
assert.equal(mutations.length, 1);
assert.equal(mutations[0].operation, "add");
programme[0].tmdbMetadata.certification = "12A";
for (const timeZone of ["Europe/London", "Europe/Dublin"]) {
  programme[0].cinemas[0].showings[0].timeZone = timeZone;
  html = renderToStaticMarkup(React.createElement(MovieDetail));
  assert.ok(html.includes("12A"));
  assert.ok(
    !html.includes("FSK"),
    "A British or Irish rating stays local even when all showings are past",
  );
}
english = true;
html = renderToStaticMarkup(React.createElement(MovieDetail));
assert.ok(html.includes("No upcoming showings for this programme day."));
assert.ok(!html.includes("Keine kommenden Vorstellungen"));
profile.syncError = true;
renderToStaticMarkup(React.createElement(ReminderHarness));
controls.toggle(movie);
assert.equal(alerts.at(-1)[0], "Cinema selection not ready");
assert.ok(alerts.at(-1)[1].includes("Could not save your cinema selection"));
assert.equal(mutations.length, 1);
process.stdout.write(
  "Movie profile context, legacy refresh and root-only profile writer checks passed.\n",
);
