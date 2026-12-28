import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { SavedSearch } from "@waslaeuftin/hooks/useSavedSearches";
import { CinemaAccount } from "@waslaeuftin/components/CinemaAccount";
import { TrackerrControls } from "@waslaeuftin/components/Trackerr";
import * as savedSearches from "@waslaeuftin/hooks/useSavedSearches";
import { EnglishContext } from "@waslaeuftin/lib/language";

const search: SavedSearch = {
  id: crypto.randomUUID(),
  title: "Original title",
  cinemaIds: [1],
  cinemas: ["Original cinema"],
  selectedTags: ["Englisch", "Untertitel"],
  timeWindow: "18",
  frequency: "daily",
  seen: [],
};
await mock.module("@waslaeuftin/hooks/useSavedSearches", () => ({
  ...savedSearches,
  useSavedSearches: () => [search],
}));
const { KinoAbos } = await import("@waslaeuftin/components/KinoAbos");

test.each([false, true])(
  "account and Trackerr copy uses the current language (%s)",
  (english) => {
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <CinemaAccount />
        <TrackerrControls enabled />
      </EnglishContext>,
    );
    expect(html).toContain(
      english
        ? "Your watchlist across devices"
        : "Merkliste auf mehreren Geräten",
    );
    expect(html).toContain(
      english ? "Connect to Trackerr" : "Mit Trackerr verbinden",
    );
  },
);

test.each([false, true])(
  "saved search results keep venue-local dates and links in either language (%s)",
  (english) => {
    const client = new QueryClient();
    client.setQueryData(["kino-abo-config"], "public-key");
    client.setQueryData(
      ["kino-abo", search.id],
      [
        {
          id: 1,
          movieId: 4,
          name: "Original title",
          cinema: "Original cinema London",
          slug: "london",
          dateTime: "2030-07-01T22:30:00Z",
          timeZone: "Europe/London",
        },
        {
          id: 2,
          movieId: 5,
          name: "Original title",
          cinema: "Original cinema Berlin",
          slug: "berlin",
          dateTime: "2030-07-01T22:30:00Z",
          timeZone: "Europe/Berlin",
        },
      ],
    );
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <QueryClientProvider client={client}>
          <KinoAbos />
        </QueryClientProvider>
      </EnglishContext>,
    );
    expect(html).toContain(english ? "Cinema alerts" : "Kino-Abos");
    expect(html).toContain(
      english
        ? "English · Subtitles · from 18:00"
        : "Englisch · Untertitel · ab 18 Uhr",
    );
    expect(html).toContain("23:30");
    expect(html).toContain("00:30");
    expect(html).toContain("/movie/4?date=2030-07-01&amp;city=london");
    expect(html).toContain("/movie/5?date=2030-07-02&amp;city=berlin");
    expect(html).toContain('value="daily"');
    expect(search.selectedTags).toEqual(["Englisch", "Untertitel"]);
    client.clear();
  },
);
