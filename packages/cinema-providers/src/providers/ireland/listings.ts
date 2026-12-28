import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { dublinTime } from "@waslaeuftin/cinema-providers/internal/providers/ireland/dublinTime";

type Venue = {
  path: string;
  title: string;
  bookingHost?: string;
  venueBookingUrls?: string[];
};
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

/**
 * Public alternative listings, verified December 2026. The official sites and
 * Admit One challenge automated requests; do not attempt to solve that challenge.
 * This source is NOT authoritative replacement coverage, so no complete windows
 * are returned. Its review IDs are not the exhibitor's native film IDs.
 * @internal Shared by the Republic of Ireland listing adapters.
 */
export const getIrishListings = async (
  cinemaId: number,
  provider: "OdeonIE" | "MoviesAt" | "CineworldIE",
  venue: Venue | undefined,
  request: Request,
): Promise<ProviderCatalog> => {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !venue)
    throw new Error(`${provider}: invalid cinema configuration`);
  const sourceUrl = `https://entertainment.ie/cinema/cinema-listings/${venue.path}/`;
  const response = await request(sourceUrl, {
    headers: { Accept: "text/html" },
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (response.status !== 200)
    throw new Error(`${provider}: listings HTTP ${response.status}`);
  const $ = load(await response.text());
  const clean = (text: string) => text.replace(/\s+/g, " ").trim();
  if (
    !$("h1")
      .toArray()
      .some((node) => clean($(node).text()) === venue.title)
  )
    throw new Error(`${provider}: wrong or unrecognised venue page`);
  const today = moment.tz("Europe/Dublin").startOf("day");
  const todayLink = $("a[href*='?day=']")
    .toArray()
    .find((node) => clean($(node).text()) === "Today");
  const anchor =
    todayLink &&
    new URL($(todayLink).attr("href")!, sourceUrl).searchParams.get("day");
  if (anchor !== today.format("DD-MM-YYYY"))
    throw new Error(`${provider}: stale or missing listings date`);
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  for (const node of $(".movie-times-block").toArray()) {
    const block = $(node);
    const name = clean(block.find("h3").text());
    if (!name) throw new Error(`${provider}: missing film title`);
    const runtime = /Running time:\s*(\d+) mins/.exec(clean(block.text()));
    const evidence = runtime
      ? { runtimeMinutes: Number(runtime[1]) }
      : undefined;
    const movieKey = name;
    for (const groupNode of block.find(".airings-block > div").toArray()) {
      const group = $(groupNode);
      const label = clean(group.find(".date-header").text()).replace(
        /^(Today|Next)\s*/,
        "",
      );
      // Date headings omit the year. Match them to this freshly dated page's
      // bounded horizon, including the December/January transition.
      const candidates = [-1, 0, 1]
        .map((offset) =>
          moment.tz(
            `${label} ${today.year() + offset}`,
            "ddd D MMM YYYY",
            "en",
            true,
            "Europe/Dublin",
          ),
        )
        .filter(
          (date) =>
            date.isValid() &&
            date.valueOf() >= today.valueOf() &&
            date.valueOf() < today.clone().add(90, "days").valueOf(),
        );
      if (candidates.length !== 1)
        throw new Error(`${provider}: invalid or unbounded listings date`);
      const day = candidates[0]!.format("YYYY-MM-DD");
      for (const timeNode of group.find(".single-time-item").toArray()) {
        const item = $(timeNode);
        const time = clean(item.find(".time-display").text());
        if (!/^\d{2}:\d{2}$/.test(time))
          throw new Error(`${provider}: invalid session time`);
        const local = `${day}T${time}:00`;
        const dateTime = dublinTime(local);
        const tags = item
          .find(".sub-type")
          .toArray()
          .map((tag) => clean($(tag).text()))
          .filter(Boolean);
        let bookingUrl: string;
        let providerSessionId: string;
        if (venue.bookingHost) {
          const url = new URL(item.attr("href") || "", sourceUrl);
          // Entertainment.ie appends a second '?' before its tracking query.
          // Extract only the observed native perfCode, not those broken tags.
          const perfCode = /^(\d+)(?:\?utm_source=entertainmentie)?$/.exec(
            url.searchParams.get("perfCode") || "",
          )?.[1];
          if (
            url.protocol !== "https:" ||
            url.host !== venue.bookingHost ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.searchParams.get("p") !== "tickets" ||
            !perfCode
          )
            throw new Error(`${provider}: invalid booking link`);
          bookingUrl = `https://${venue.bookingHost}/?p=tickets&perfCode=${perfCode}`;
          providerSessionId = `${venue.bookingHost}:${perfCode}`;
        } else {
          const href = block.find("a.btn-book-tickets").attr("href");
          const url = new URL(href || "", sourceUrl);
          if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            !venue.venueBookingUrls?.includes(url.href)
          )
            throw new Error(`${provider}: invalid venue booking link`);
          // The alternative supplies no native session ID or seat-picker link.
          // Keep the source-derived composite explicitly namespaced, and link to
          // the source's official venue page rather than inventing a checkout.
          bookingUrl = url.href;
          providerSessionId = `entertainment.ie:${venue.path}:${encodeURIComponent(name)}:${local}:${encodeURIComponent(tags.join("|"))}`;
        }
        const showing = {
          cinemaId,
          provider,
          movieName: name,
          dateTime,
          providerSessionId,
          bookingUrl,
          showingAdditionalData: tags,
          evidence,
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            timezone: "Europe/Dublin",
            sessionIdentity: venue.bookingHost
              ? "native-perfCode"
              : "listing-composite",
            bookingUrlKind: venue.bookingHost ? "session" : "venue",
          },
        };
        const existing = showings.get(providerSessionId);
        if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
          throw new Error(
            `${provider}: conflicting session ${providerSessionId}`,
          );
        showings.set(providerSessionId, showing);
        movies.set(movieKey, {
          cinemaId,
          provider,
          name,
          evidence,
          sourceMetadata: { sourceUrl, fetchedAt },
        });
      }
    }
  }
  if (!showings.size)
    throw new Error(`${provider}: empty or unrecognised programme`);
  return {
    provider,
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
};

export const getCineworldIeMovies = async (
  cinemaId: number,
  id: string,
  request: Request = fetch,
): Promise<ProviderCatalog> =>
  getIrishListings(
    cinemaId,
    "CineworldIE",
    id === "X07A4"
      ? {
          path: "dublin/cineworld-dublin",
          title: "Cineworld Dublin",
          venueBookingUrls: ["https://www.cineworld.ie/"],
        }
      : undefined,
    request,
  );
