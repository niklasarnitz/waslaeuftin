import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { parseWallTime } from "@waslaeuftin/cinema-providers/internal/providers/parseWallTime";

const PROVIDER = "LiveTicket";
const ORIGIN = "https://www.liveticket.it";
const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const months = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
];

function romeTime(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new Error("LiveTicket: invalid Rome session time");
  return parseWallTime(`${value}:00`, "Europe/Rome");
}

function nativeUrl(value: string, base: string): URL {
  const url = new URL(value, base);
  if (
    !["www.liveticket.it", "liveticket.it"].includes(url.hostname) ||
    !["https:", "http:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password
  )
    throw new Error("LiveTicket: foreign native link");
  url.protocol = "https:";
  url.hostname = "www.liveticket.it";
  return url;
}

const nativeId = (url: URL, path: string) => {
  const ids = [...url.searchParams].filter(
    ([key]) => key.toLowerCase() === "id",
  );
  if (
    url.pathname.toLowerCase() !== path ||
    ids.length !== 1 ||
    !/^[1-9]\d*$/.test(ids[0]?.[1] ?? "")
  )
    throw new Error("LiveTicket: missing native identity");
  return ids[0]![1];
};

const isEdition = (a: string, b: string) => {
  const [short, long] = [a.toLowerCase(), b.toLowerCase()].sort(
    (x, y) => x.length - y.length,
  ) as [string, string];
  return (
    long.startsWith(short) && !/^[\p{L}\p{N}]/u.test(long.slice(short.length))
  );
};

/** A public venue path without leading/trailing slashes, never a circuit URL. */
export async function getLiveTicketMovies(
  cinemaId: number,
  mapping: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<ProviderCatalog> {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    mapping.length > 160 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(mapping)
  )
    throw new Error("LiveTicket: invalid cinema or venue path mapping");
  const sourceUrl = `${ORIGIN}/${mapping}`;
  const read = async (url: string) => {
    const response = await request(url, { Accept: "text/html" });
    if (response.status !== 200)
      throw new Error(`LiveTicket: ${describeFailedResponse(response)}`);
    return load(response.body);
  };
  const $ = await read(sourceUrl);
  const canonicalHref = $("link[rel=canonical]").attr("href");
  if (!canonicalHref) throw new Error("LiveTicket: missing venue canonical");
  const canonical = nativeUrl(canonicalHref, sourceUrl);
  if (canonical.pathname.replace(/\/$/, "") !== `/${mapping}`)
    throw new Error("LiveTicket: venue canonical does not match mapping");
  const venueId = nativeId(
    nativeUrl($("meta[property='og:url']").attr("content") ?? "", sourceUrl),
    "/elenco_opere.aspx",
  );
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();

  /** Validates one event page and sets its time; undefined if it is no film. */
  const readEvent = async (
    id: string,
    slot: { url: string; time?: Date },
    name: string,
    labels: string[],
  ) => {
    const detail = await read(slot.url);
    if (
      clean(detail(".InfoBoxText").first().text())
        .split("|")[0]
        ?.trim()
        .toLowerCase() !== "cinema"
    )
      return;
    const venueLinks = detail("a[href]")
      .toArray()
      .filter((anchor) => {
        const href = detail(anchor).attr("href") ?? "";
        return /\/elenco_opere\.aspx\?/i.test(href);
      });
    if (
      venueLinks.some(
        (anchor) =>
          nativeId(
            nativeUrl(detail(anchor).attr("href")!, sourceUrl),
            "/elenco_opere.aspx",
          ) !== venueId,
      )
    )
      throw new Error("LiveTicket: event does not match native venue");
    const events: Record<string, unknown>[] = [];
    for (const script of detail(
      "script[type='application/ld+json']",
    ).toArray()) {
      const value: unknown = JSON.parse(detail(script).text());
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        "@type" in value &&
        value["@type"] === "Event"
      )
        events.push(value);
    }
    const event = events[0];
    if (
      events.length !== 1 ||
      typeof event?.name !== "string" ||
      clean(event.name) !== name ||
      typeof event.url !== "string" ||
      nativeId(nativeUrl(event.url, sourceUrl), "/evento.aspx") !== id ||
      typeof event.startDate !== "string"
    )
      throw new Error("LiveTicket: conflicting or missing event evidence");
    // Many venues deliberately render their name as plain text, without an
    // elenco_opere link. Require the structured place AND city to match a
    // programme location exactly instead of guessing from page titles.
    if (!venueLinks.length) {
      const place = event.location;
      const address =
        place && typeof place === "object" && "address" in place
          ? place.address
          : undefined;
      const placeName =
        place && typeof place === "object" && "name" in place
          ? place.name
          : undefined;
      const city =
        address && typeof address === "object" && "addressLocality" in address
          ? address.addressLocality
          : undefined;
      if (
        typeof placeName !== "string" ||
        typeof city !== "string" ||
        !labels.includes(clean(`${placeName} a ${city}`))
      )
        throw new Error(
          "LiveTicket: event does not match native venue location",
        );
    }
    const eventTime = romeTime(event.startDate);
    if (slot.time && slot.time.getTime() !== eventTime.getTime())
      throw new Error("LiveTicket: calendar and event times disagree");
    slot.time = eventTime;
    return event;
  };

  for (const element of $(".Prod_EventsListItem").toArray()) {
    const production = $(element);
    const poster = production
      .find("img[id$='_imgProductionBlurred']")
      .attr("src");
    // Only the film-catalogue poster namespace is admitted. Custom event art,
    // subscriptions, theatre and music cards are not evidence of a film.
    if (
      !poster ||
      !/^\/bolappsvc\/poster\/\d+\/[a-zA-Z0-9_-]+\.jpg$/.test(poster)
    )
      continue;
    const name = clean(production.find("[id$='_ctlProductionTitle']").text());
    if (!name) throw new Error("LiveTicket: missing film title");
    // The poster catalogue key is stable across the production's dates. The
    // numeric carousel prefix is a UI key, NOT an opera.aspx film identifier.
    const providerFilmId = `${mapping}:${poster.slice("/bolappsvc/".length)}`;
    const location = production.find(
      "[id$='_ctlLocationMultiEvent'], [id$='_ctlLocationSingleEvent']",
    );
    const labels = location
      .toArray()
      .map((node) =>
        clean(
          $(node)
            .find("[id$='_ctlLocation'], [id$='_ctlEventLocation']")
            .text(),
        ),
      );
    // Halls of one venue are listed as separate locations: "Name Sala 2 a City".
    const venues = new Set(
      labels.map((label) => label.replace(/ Sala \S+(?= a )/i, "")),
    );
    if (
      !labels.length ||
      (labels.length > 1 && (venues.size > 1 || !labels[0]))
    )
      throw new Error("LiveTicket: multi-venue or unscoped film programme");
    const slots = new Map<string, { url: string; time?: Date }>();
    const dates = new Map<string, string>();
    for (const item of location.find(".carousel-item[id]").toArray()) {
      const node = $(item);
      const parts = node
        .children("div")
        .toArray()
        .map((child) => clean($(child).text()));
      if (parts.length !== 3 || !/^\d{4}$/.test(parts[0] ?? "")) continue;
      const month = months.indexOf((parts[1] ?? "").toLowerCase()) + 1;
      const day = /(?:^|\s)(\d{1,2})$/.exec(parts[2] ?? "")?.[1];
      if (!month || !day) throw new Error("LiveTicket: invalid calendar date");
      dates.set(
        node.attr("id")!,
        `${parts[0]}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`,
      );
    }
    const addSlot = (href: string, time?: Date) => {
      const url = nativeUrl(href, sourceUrl);
      const id = nativeId(url, "/evento.aspx");
      const caller = url.searchParams.get("CallingPageUrl");
      if (
        caller &&
        nativeUrl(caller, sourceUrl).pathname.replace(/\/$/, "") !==
          `/${mapping}`
      )
        throw new Error("LiveTicket: session belongs to another venue path");
      const slot = {
        url: `${ORIGIN}/evento.aspx?Id=${id}`,
        ...(time ? { time } : {}),
      };
      const previous = slots.get(id);
      if (previous && previous.time?.getTime() !== time?.getTime())
        throw new Error("LiveTicket: conflicting native session");
      slots.set(id, slot);
    };
    for (const item of location
      .find("[onclick*='selectEventInProduction']")
      .toArray()) {
      const node = $(item);
      // Read the public booking URL as data; never evaluate site JavaScript.
      const href = /selectEventInProduction\('[^']+', '([^']+)'/.exec(
        node.attr("onclick") ?? "",
      )?.[1];
      if (!href) throw new Error("LiveTicket: unrecognised session selector");
      const date = dates.get((node.attr("id") ?? "").replace(/_\d+$/, ""));
      const time = clean(node.text());
      if (!date || !/^\d{2}:\d{2}$/.test(time))
        throw new Error("LiveTicket: missing session calendar time");
      addSlot(href, romeTime(`${date}T${time}`));
    }
    for (const item of location.find("a[id$='_lnkInstantBuy'][href]").toArray())
      addSlot($(item).attr("href")!);
    const first = slots.entries().next().value;
    if (!first) continue;
    // One ordinary, public event detail per film validates the classification,
    // native venue identity, title and calendar interpretation. No checkout.
    const event = await readEvent(...first, name, labels);
    if (!event) continue;
    // A hall with a single session shows its time only on the event page.
    for (const [id, slot] of slots)
      if (!slot.time && !(await readEvent(id, slot, name, labels)))
        throw new Error("LiveTicket: mixed film and non-film sessions");
    const sourceMetadata = {
      sourceUrl,
      fetchedAt,
      mapping,
      venueId,
      classification: "Cinema",
      classificationSourceUrl: first[1].url,
      location: event.location,
      fallback: {
        posterUrl: `${ORIGIN}${poster}`,
        synopsis: clean(
          production.find("[id$='_ctlProductionPreview']").text(),
        ),
      },
    };
    const movie = {
      cinemaId,
      provider: PROVIDER,
      providerFilmId,
      name,
      sourceMetadata,
    };
    // Editions may share a poster if one title extends the other, such as
    // "Film" and "Film (VOS)". Unrelated titles must not share an identity.
    const titles = [...movies.values()]
      .filter((other) => other.providerFilmId === providerFilmId)
      .map((other) => other.name);
    if (titles.length && !titles.some((title) => isEdition(title, name)))
      throw new Error("LiveTicket: conflicting native film");
    movies.set(JSON.stringify([providerFilmId, name]), movie);
    for (const [id, slot] of slots) {
      if (!slot.time) throw new Error("LiveTicket: missing session time");
      const providerSessionId = `${mapping}:${id}`;
      const showing = {
        cinemaId,
        provider: PROVIDER,
        providerFilmId,
        providerSessionId,
        movieName: name,
        dateTime: slot.time,
        bookingUrl: slot.url,
        showingAdditionalData: [],
        sourceMetadata: { ...sourceMetadata, sessionId: id, booking: {} },
      };
      const previous = showings.get(providerSessionId);
      if (
        previous &&
        (previous.providerFilmId !== providerFilmId ||
          previous.movieName !== name ||
          previous.dateTime.getTime() !== slot.time.getTime())
      )
        throw new Error("LiveTicket: conflicting native session");
      showings.set(providerSessionId, showing);
    }
  }
  if (!showings.size)
    throw new Error(
      "LiveTicket: empty, unrecognised or unscoped FILM programme",
    );
  // A partial public listing must never authorize replacement/deletion.
  return {
    provider: PROVIDER,
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}
