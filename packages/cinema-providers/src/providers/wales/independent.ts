import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import type { RawProviderShowing } from "@waslaeuftin/cinema-providers/internal/RawProviderShowing";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const venues = {
  "builth-wells": {
    tenant: "wyeside",
    rooms: { "907260": "Wyeside" },
    layouts: [
      "Castle Cinema",
      "Market Theatre Live",
      "Market Cinema Unreserved",
    ],
    categories: ["Films"],
  },
  monmouth: {
    tenant: "monmouth-savoy",
    rooms: { "126558861": "Monmouth Savoy" },
    layouts: ["Unreserved Seating", "Monmouth Savoy Current SP"],
    categories: [],
  },
  cardigan: {
    tenant: "mwldan",
    rooms: {
      "126559829": "Mwldan 1",
      "126559830": "Mwldan 2",
      "126557380": "Mwldan 3",
    },
    layouts: ["Mwldan 1", "Mwldan 2", "Mwldan 3"],
    categories: ["Cinema 2D / Sinema 2D", "TMFS / CFFTM"],
  },
} satisfies Record<
  string,
  {
    tenant: string;
    rooms: Record<string, string>;
    layouts: string[];
    categories: string[];
  }
>;

type VenueId = keyof typeof venues;
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

const monmouthCategories = [
  { url: "https://monmouth-savoy.co.uk/whats-on/cinema/", heading: "Cinema" },
  {
    url: "https://monmouth-savoy.co.uk/whats-on/special-cinema-events/",
    heading: "Special Cinema Events",
  },
];

function venue(id: string) {
  if (!Object.hasOwn(venues, id))
    throw new Error("WelshIndependent: unknown venue");
  return venues[id as VenueId];
}

function nativeId(value: string | undefined): string {
  if (!value || !/^[1-9]\d*$/.test(value))
    throw new Error("WelshIndependent: invalid native ID");
  return value;
}

// Element type is inferred from Cheerio rather than depending on its DOM library.
type XmlElement = ReturnType<ReturnType<typeof load>>;
function field(element: XmlElement, name: string, empty = false): string {
  const nodes = element.children(name);
  if (nodes.length !== 1 || (!empty && !nodes.text().trim()))
    throw new Error(`WelshIndependent: missing or repeated ${name}`);
  return nodes.text().trim();
}

function booking(
  value: string,
  tenant: string,
  showId: string,
  eventId?: string,
): string {
  const url = new URL(value);
  const base = `/shows/${showId}/events`;
  const paths = eventId
    ? [`${base}/${eventId}`, `${base}/${eventId}/seats`]
    : [base];
  if (
    url.protocol !== "https:" ||
    url.host !== `${tenant}.ticketsolve.com` ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !paths.includes(url.pathname)
  )
    throw new Error(
      "WelshIndependent: booking URL does not match native IDs / tenant",
    );
  return url.href;
}

function londonInstant(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    throw new Error("WelshIndependent: showtime requires an explicit offset");
  const parsed = moment.parseZone(value, moment.ISO_8601, true);
  const normalized = value.replace(/Z$/, "+00:00");
  if (
    !parsed.isValid() ||
    parsed.format("YYYY-MM-DDTHH:mm:ssZ") !== normalized ||
    parsed.clone().tz("Europe/London").format("YYYY-MM-DDTHH:mm:ssZ") !==
      normalized
  )
    throw new Error("WelshIndependent: invalid date or London offset");
  // An explicit offset disambiguates either occurrence of the autumn hour.
  return parsed.toDate();
}

/** Monmouth leaves categories blank in XML, including on live shows. This is
 * category membership only; HTML never supplies showtimes or session identities. */
export function parseMonmouthCinemaMembership(
  html: string,
  heading: string,
): Set<string> {
  const $ = load(html);
  if ($("h1").text().trim() !== heading || $(".post-content").length !== 1)
    throw new Error(
      "WelshIndependent: unrecognised Monmouth cinema category page",
    );
  const ids = new Set<string>();
  $(".post-content a[href]").each((_, node) => {
    const href = $(node).attr("href") ?? "";
    if (!href.includes("ticketsolve.com")) return;
    const match =
      /^https:\/\/monmouth-savoy\.ticketsolve\.com\/shows\/([1-9]\d*)\/events$/.exec(
        href,
      );
    if (!match?.[1])
      throw new Error("WelshIndependent: invalid cinema membership link");
    booking(href, "monmouth-savoy", match[1]);
    ids.add(match[1]);
  });
  if (!ids.size)
    throw new Error("WelshIndependent: empty Monmouth cinema category");
  return ids;
}

/** Public Ticketsolve XML only. No guessed categories, years, or booking URLs.
 * Do not infer replacement coverage: feeds and external category pages can differ. */
export function parseWelshIndependentXml(
  cinemaId: number,
  venueId: string,
  xml: string,
  cinemaMembership?: ReadonlySet<string>,
): ProviderCatalog {
  const config = venue(venueId);
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("WelshIndependent: invalid cinema ID");
  const envelope = xml.replace(/<!--[\s\S]*?-->/g, "");
  if (
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    !/^\s*(?:<\?xml[^?]*\?>\s*)?<venues>/.test(envelope) ||
    !/<\/venues>\s*$/.test(envelope)
  )
    throw new Error("WelshIndependent: incomplete or unrecognised XML feed");
  const $ = load(xml, { xml: true });
  if ($.root().children().length !== 1 || $("venues").length !== 1)
    throw new Error("WelshIndependent: invalid XML root");
  if (venueId === "monmouth" && !cinemaMembership?.size)
    throw new Error(
      "WelshIndependent: Monmouth requires verified cinema membership",
    );

  const showings = new Map<string, RawProviderShowing>();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const signatures = new Map<string, string>();
  const statuses = new Set(["available", "sold out"]);
  const rooms: Record<string, string> = config.rooms;
  let recognizedVenues = 0;
  $("venues > venue").each((_, roomNode) => {
    const room = $(roomNode);
    const roomId = nativeId(room.attr("id"));
    if (!Object.hasOwn(rooms, roomId)) return;
    if (field(room, "name") !== rooms[roomId])
      throw new Error("WelshIndependent: venue ID/name mismatch");
    recognizedVenues++;
    room
      .children("shows")
      .children("show")
      .each((_, showNode) => {
        const show = $(showNode);
        const category = field(show, "event_category", true);
        const showId = nativeId(show.attr("id"));
        if (
          venueId === "monmouth"
            ? !cinemaMembership?.has(showId) || category !== ""
            : !(config.categories as string[]).includes(category)
        )
          return;
        const showStatus = field(show, "status");
        if (!statuses.has(showStatus)) return;
        const showUrl = booking(field(show, "url"), config.tenant, showId);
        const sourceName = field(show, "name");
        const relaxed = /\s*-\s*Relaxed Screening$/i.test(sourceName);
        const name = sourceName
          .replace(/\s*-\s*Relaxed Screening$/i, "")
          .replace(/\s*\((?:U|PG|12A?|15|18)(?: tbc)?\)\s*$/i, "")
          .replace(/\s*\(Cert TBC\)\s*$/i, "")
          .trim();
        if (!name) throw new Error("WelshIndependent: empty film title");
        const tags = show
          .children("tags")
          .children("tag")
          .map((_, node) => $(node).text().trim())
          .get();
        const providerFilmId = `${venueId}:${showId}`;
        const film = {
          cinemaId,
          name,
          provider: "WelshIndependent",
          providerFilmId,
          sourceMetadata: {
            sourceUrl: `https://${config.tenant}.ticketsolve.com/shows.xml`,
            showUrl,
            sourceName,
            category,
            tags,
            fallback: movieFallback(
              { overview: show.children("description").text() },
              showUrl,
            ),
          },
        };
        const previousFilm = movies.get(providerFilmId);
        if (
          previousFilm &&
          JSON.stringify(previousFilm) !== JSON.stringify(film)
        )
          throw new Error("WelshIndependent: conflicting show ID");

        show
          .children("events")
          .children("event")
          .each((_, eventNode) => {
            const event = $(eventNode);
            const status = field(event, "status");
            if (!statuses.has(status)) return;
            const layout = field(event, "venue_layout");
            if (!config.layouts.includes(layout)) return;
            const eventId = nativeId(event.attr("id"));
            if (nativeId(field(event, "event_number")) !== eventId)
              throw new Error("WelshIndependent: event number/ID mismatch");
            const url = booking(
              field(event, "url"),
              config.tenant,
              showId,
              eventId,
            );
            const dateTime = londonInstant(field(event, "date_time_iso"));
            const attribute = field(event, "event_attribute", true);
            const labels = new Set<string>();
            if (attribute) labels.add(attribute);
            if (relaxed) labels.add("Relaxed Screening");
            // Show-level subtitled/relaxed/baby tags advertise *some* screenings,
            // not every event. Only event_attribute may apply those to a session.
            if (tags.includes("audiodescribed"))
              labels.add("Audio description available");
            if (tags.includes("welsh_language")) labels.add("Welsh language");
            if (status === "sold out" || showStatus === "sold out")
              labels.add("Sold out");
            const providerSessionId = `${venueId}:${eventId}`;
            const showing: RawProviderShowing = {
              cinemaId,
              movieName: name,
              provider: "WelshIndependent",
              providerFilmId,
              providerSessionId,
              bookingUrl: url,
              dateTime,
              showingAdditionalData: [...labels].sort(),
              sourceMetadata: {
                sourceUrl: `https://${config.tenant}.ticketsolve.com/shows.xml`,
                venueLayout: layout,
                status,
                showStatus,
                attribute,
                comment: field(event, "comment", true),
                timezone: "Europe/London",
              },
            };
            // Mwldan repeats whole shows/events under multiple screen venue blocks.
            // Ignore the enclosing screen when comparing an event's actual layout.
            const signature = JSON.stringify(showing);
            const previous = signatures.get(providerSessionId);
            if (previous && previous !== signature)
              throw new Error("WelshIndependent: conflicting session ID");
            signatures.set(providerSessionId, signature);
            showings.set(providerSessionId, showing);
            movies.set(providerFilmId, film);
          });
      });
  });
  if (!recognizedVenues || !showings.size)
    throw new Error("WelshIndependent: no verified cinema events / venues");
  return {
    provider: "WelshIndependent",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}

export async function getWelshIndependentMovies(
  cinemaId: number,
  venueId: string,
  request: Request = fetch,
): Promise<ProviderCatalog> {
  const config = venue(venueId);
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("WelshIndependent: invalid cinema ID");
  const read = async (url: string, accept: string) => {
    const response = await request(url, {
      headers: { Accept: accept },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status !== 200)
      throw new Error(`WelshIndependent: programme HTTP ${response.status}`);
    return response.text();
  };
  const [xml, memberships] = await Promise.all([
    read(
      `https://${config.tenant}.ticketsolve.com/shows.xml`,
      "application/xml",
    ),
    venueId === "monmouth"
      ? Promise.all(
          monmouthCategories.map(async ({ url, heading }) =>
            parseMonmouthCinemaMembership(
              await read(url, "text/html"),
              heading,
            ),
          ),
        )
      : Promise.resolve([]),
  ]);
  return parseWelshIndependentXml(
    cinemaId,
    venueId,
    xml,
    new Set(memberships.flatMap((ids) => [...ids])),
  );
}
