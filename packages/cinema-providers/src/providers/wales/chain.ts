import { isDeepStrictEqual } from "node:util";
import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

type Provider = "Merlin" | "Picturedrome" | "Reel";
const fail = (message: string): never => {
  throw new Error(`WelshChain: ${message}`);
};

/** Public programme HTML only; never request a checkout or evaluate page scripts. */
export const createWelshChainClient = (
  request: typeof fetchTextWithBun = fetchTextWithBun,
  now: () => Date = () => new Date(),
) => ({
  async getMovies(
    cinemaId: number,
    provider: Provider,
    venueId: string,
  ): Promise<ProviderCatalog> {
    if (
      !Number.isSafeInteger(cinemaId) ||
      cinemaId <= 0 ||
      !(
        (provider === "Merlin" && ["rhyl", "prestatyn"].includes(venueId)) ||
        (provider === "Picturedrome" && venueId === "blackwood") ||
        (provider === "Reel" && venueId === "port-talbot")
      )
    )
      return fail("invalid cinema configuration");
    const sourceUrl =
      provider === "Merlin"
        ? `https://${venueId}.merlincinemas.co.uk/`
        : provider === "Picturedrome"
          ? "https://blackwood.picturedromecinemas.co.uk/"
          : "https://reelcinemas.co.uk/port-talbot/whatson/";
    // Reel blocks the production datacenter IP, like UCI. The others stay direct.
    const response = await request(
      sourceUrl,
      { Accept: "text/html" },
      undefined,
      (provider === "Reel" && process.env.UCI_PROXY_URL) || undefined,
    );
    if (response.status !== 200)
      return fail(`programme HTTP ${response.status}`);
    const $ = load(response.body);
    const today = moment.tz(now(), "Europe/London").startOf("day");
    if (!today.isValid()) return fail("invalid clock");
    const fetchedAt = now().toISOString();
    const movies = new Map<string, ProviderCatalog["movies"][number]>();
    const showings = new Map<string, ProviderCatalog["showings"][number]>();
    // Picturedrome publishes relative/day-month tabs, not ISO dates. Resolve
    // only within a bounded future year, checking the advertised weekday too.
    const panels = new Map<string, string>();
    if (provider === "Picturedrome") {
      for (const node of $("#scheduleTabs button[data-target]").toArray()) {
        const label = $(node).text().trim().replace(/\s+/g, " ");
        const matches: string[] = [];
        for (let offset = 0; offset < 366; offset++) {
          const date = today.clone().add(offset, "days");
          if (
            (label === "Today" && offset === 0) ||
            (label === "Tomorrow" && offset === 1) ||
            date.locale("en").format("ddd DD MMM") === label
          )
            matches.push(date.format("YYYY-MM-DD"));
        }
        const target = $(node).attr("data-target")!;
        if (!/^\d+$/.test(target) || matches.length !== 1 || panels.has(target))
          return fail("invalid or ambiguous programme tab");
        panels.set(target, matches[0]!);
      }
    }
    const cards =
      provider === "Merlin"
        ? $(".films_on_day [data-frame]:not([data-frame='full']) .filmCard")
        : provider === "Reel"
          ? $(".nowshowing_film_box_outer")
          : $("[id^='panel'] h2 a[href^='event/']").closest(".grid-flow-col");
    for (const node of cards.toArray()) {
      const card = $(node);
      const links = card.find(
        provider === "Reel"
          ? "a.show_time_in"
          : provider === "Merlin"
            ? ".times a"
            : "a.perfButton",
      );
      if (!links.length) continue;
      let date: string;
      let filmId: string | undefined;
      let name: string;
      let filmUrl: string | undefined;
      if (provider === "Merlin") {
        date = card.closest("[data-frame]").attr("data-frame")!;
        filmId = /^(\d+)-/.exec(card.attr("data-film") ?? "")?.[1];
        name = card.find("h2").first().text().trim();
      } else if (provider === "Reel") {
        const key = /\bnowshowingslider_(\d{4})(\d{2})(\d{2})\b/.exec(
          card.attr("class") ?? "",
        );
        if (!key) return fail("missing session date");
        date = `${key[1]}-${key[2]}-${key[3]}`;
        const title = card.find(".reel_title h2 a");
        filmUrl = title.attr("href");
        filmId =
          /^https:\/\/reelcinemas\.co\.uk\/port-talbot\/film\/(\d+)\/[a-z0-9-]+\/$/.exec(
            filmUrl ?? "",
          )?.[1];
        name = title.text().trim();
      } else {
        const panel = card.closest(".tab-content").attr("id") ?? "";
        date = panels.get(panel.replace(/^panel/, "")) ?? "";
        const title = card.find("h2 a");
        filmId = /^event\/(\d+)$/.exec(title.attr("href") ?? "")?.[1];
        filmUrl = new URL(title.attr("href") ?? "", sourceUrl).href;
        name = title.text().trim();
      }
      if (!filmId || !name || !/^\d{4}-\d{2}-\d{2}$/.test(date))
        return fail("missing film identity or date");
      parseLondonTime(`${date}T12:00:00`);
      const runtime = /Running time:\s*(\d+)\s*mins/i.exec(card.text());
      const evidence = runtime
        ? { runtimeMinutes: Number(runtime[1]) }
        : undefined;
      const fallback = movieFallback(
        {
          posterUrl:
            provider === "Merlin"
              ? card.find(".img").attr("data-src")
              : card.find("img").first().attr("src"),
          certification:
            provider === "Merlin"
              ? card.find("[data-cert]").attr("data-cert")
              : undefined,
        },
        sourceUrl,
      );
      const movie = {
        cinemaId,
        provider,
        providerFilmId: filmId,
        name,
        ...(evidence ? { evidence } : {}),
        sourceMetadata: { sourceUrl, fetchedAt, filmUrl, fallback },
      };
      if (movies.has(filmId) && !isDeepStrictEqual(movies.get(filmId), movie))
        return fail("conflicting film");
      movies.set(filmId, movie);
      for (const node of links.toArray()) {
        const link = $(node);
        const booking = new URL(link.attr("href") ?? "", sourceUrl);
        const ticketHost =
          provider === "Merlin"
            ? `merlin${venueId}.admit-one.eu`
            : "pdblack.admit-one.eu";
        const id =
          provider === "Reel"
            ? /^\/port-talbot\/booknow\/(\d+)\/$/.exec(booking.pathname)?.[1]
            : booking.searchParams.get("perfCode");
        if (
          booking.protocol !== "https:" ||
          booking.username ||
          booking.password ||
          booking.hash ||
          !id ||
          !/^\d+$/.test(id) ||
          (provider === "Reel"
            ? booking.host !== "reelcinemas.co.uk" || !!booking.search
            : booking.host !== ticketHost ||
              (provider === "Merlin"
                ? booking.pathname !== "/" ||
                  booking.searchParams.get("p") !== "tickets"
                : booking.pathname !== "/tickets/") ||
              [...booking.searchParams.keys()].some(
                (key) =>
                  ![
                    "perfCode",
                    ...(provider === "Merlin" ? ["p"] : []),
                  ].includes(key),
              ) ||
              [...booking.searchParams.keys()].some(
                (key) => booking.searchParams.getAll(key).length !== 1,
              ))
        )
          return fail("unapproved booking URL");
        const times = link.text().match(/\b\d{2}:\d{2}\b/g);
        if (times?.length !== 1)
          return fail("missing or ambiguous session time");
        const dateTime = parseLondonTime(`${date}T${times[0]}:00`);
        const labels =
          provider === "Reel"
            ? link
                .closest(".show_time_button_wrap")
                .find(".show_time_label")
                .map((_, el) => $(el).text().trim())
                .get()
            : link
                .find("[title]")
                .map((_, el) => $(el).attr("title")!)
                .get();
        if (link.find(".a1-event-audio-described").length)
          labels.push("Audio description");
        const showing = {
          cinemaId,
          provider,
          providerFilmId: filmId,
          providerSessionId: `${venueId}:${id}`,
          movieName: name,
          dateTime,
          bookingUrl: booking.href,
          ...(evidence ? { evidence } : {}),
          showingAdditionalData: [...new Set(labels)],
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            date,
            timezone: "Europe/London",
          },
        };
        if (showings.has(id) && !isDeepStrictEqual(showings.get(id), showing))
          return fail("conflicting session");
        showings.set(id, showing);
      }
    }
    if (!showings.size) return fail("empty or unrecognised programme");
    // Public HTML may be filtered, truncated or contain only advance bookings.
    // It does not establish replacement coverage, including across empty days.
    return {
      provider,
      fetchedCinemaIds: [cinemaId],
      cinemaSourceKeys: { [cinemaId]: venueId },
      movies: [...movies.values()],
      showings: [...showings.values()],
    };
  },
});

export const getWelshChainMovies = (
  cinemaId: number,
  provider: Provider,
  venueId: string,
): Promise<ProviderCatalog> =>
  createWelshChainClient().getMovies(cinemaId, provider, venueId);
