import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import {
  movieFallback,
  plainText,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

type Node = [string, string, unknown, Record<string, unknown>];
// Canonical public origin; www redirects through Queue-it before redirecting here.
const origin = "https://ucicinemas.it";
const fail = (): never => {
  throw new Error("UciItalia: unrecognised or incomplete programme");
};
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail();
const string = (value: unknown): string =>
  typeof value === "string" && value.trim() ? value.trim() : fail();

/** Read only JSON Flight records, never execute page scripts. Resolve streamed children,
 * including sessions that are not yet attached to the server-rendered HTML DOM. */
const flight = (html: string) => {
  const $ = load(html);
  let stream = "";
  $("script:not([src])").each((_, script) => {
    const source = $(script).text();
    const match = /^self\.__next_f\.push\((\[[\s\S]*\])\)\s*;?$/.exec(source);
    if (!match) return;
    const entry: unknown = JSON.parse(match[1]!);
    if (Array.isArray(entry) && entry[0] === 1 && typeof entry[1] === "string")
      stream += entry[1];
  });
  const records = new Map<string, unknown>();
  // T records are byte-length-prefixed UTF-8, not newline delimited. They may
  // contain line breaks and be followed immediately by a JSON component record.
  const bytes = Buffer.from(stream);
  let cursor = 0;
  while (cursor < bytes.length) {
    const colon = bytes.indexOf(58, cursor);
    if (colon < 0) return fail();
    const id = bytes.subarray(cursor, colon).toString();
    if (!/^[a-f0-9]*$/.test(id)) return fail();
    cursor = colon + 1;
    if (bytes[cursor] === 84) {
      const comma = bytes.indexOf(44, cursor);
      const hex = bytes.subarray(cursor + 1, comma).toString();
      if (comma < 0 || !/^[a-f0-9]+$/.test(hex)) return fail();
      cursor = comma + 1 + Number.parseInt(hex, 16);
      if (cursor > bytes.length) return fail();
      continue;
    }
    const end = bytes.indexOf(10, cursor);
    if (end < 0) return fail();
    const payload = bytes.subarray(cursor, end).toString();
    if (id && (payload.startsWith("[") || payload.startsWith("{"))) {
      if (records.has(id)) return fail();
      records.set(id, JSON.parse(payload) as unknown);
    }
    cursor = end + 1;
  }
  if (!records.size) fail();
  const nodes = (value: unknown, seen = new Set<string>()): Node[] => {
    if (typeof value === "string" && /^\$L?[a-f0-9]+$/.test(value)) {
      const id = value.replace(/^\$L?/, "");
      if (seen.has(id) || !records.has(id)) return fail();
      return nodes(records.get(id), new Set([...seen, id]));
    }
    if (!Array.isArray(value)) return [];
    if (value[0] === "$" && typeof value[1] === "string") {
      const node = value as Node;
      const props = object(node[3]);
      return [node, ...nodes(props.children, seen)];
    }
    return value.flatMap((child: unknown) => nodes(child, seen));
  };
  // Top-level traversal deliberately does not resolve references: unrelated page
  // components may contain Flight-specific data; programme subtrees are strict.
  const inline = (value: unknown): Node[] => {
    if (!Array.isArray(value)) return [];
    if (value[0] === "$" && typeof value[1] === "string") {
      const node = value as Node;
      return [node, ...inline(object(node[3]).children)];
    }
    return value.flatMap((child: unknown) => inline(child));
  };
  return { all: [...records.values()].flatMap(inline), nodes };
};

const localTime = (date: string, time: string) => {
  const wall = `${date}T${time}:00`;
  const parsed = moment.tz(wall, "YYYY-MM-DDTHH:mm:ss", true, "Europe/Rome");
  if (!parsed.isValid() || parsed.format("YYYY-MM-DDTHH:mm:ss") !== wall)
    return fail();
  // An ambiguous autumn hour has no source offset, so do not guess one.
  if (
    [-60, 60].some(
      (minutes) =>
        parsed.clone().add(minutes, "minutes").format("YYYY-MM-DDTHH:mm:ss") ===
        wall,
    )
  )
    return fail();
  return parsed.toDate();
};

/** mapping is the exact public /cinema/ slug, e.g. uci-cinemas-bicocca-milano. */
export const getUciItaliaMovies = async (
  cinemaId: number,
  mapping: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !/^uci-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mapping)
  )
    fail();
  const sourceUrl = `${origin}/cinema/${mapping}`;
  const read = async (url: string) => {
    // Like UCI Germany, the site blocks the production datacenter IP.
    const response = await request(
      url,
      { Accept: "text/html" },
      undefined,
      process.env.UCI_PROXY_URL || undefined,
    );
    if (response.status !== 200)
      throw new Error(`UciItalia: ${describeFailedResponse(response)}`);
    return flight(response.body);
  };
  const initial = await read(sourceUrl);
  const selector = (page: ReturnType<typeof flight>) => {
    const selectors = page.all.filter(
      (node) =>
        Array.isArray(node[3].days) && typeof node[3].selectedDay === "string",
    );
    if (selectors.length !== 1) return fail();
    return selectors[0]![3];
  };
  const first = selector(initial);
  const days = first.days as unknown[];
  const today = moment.tz("Europe/Rome").format("YYYY-MM-DD");
  const upper = moment.tz("Europe/Rome").add(90, "days").format("YYYY-MM-DD");
  if (!days.length || days.length > 90 || new Set(days).size !== days.length)
    fail();
  const dates = days.map((day) => {
    const date = string(day);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > upper)
      fail();
    localTime(date, "00:00");
    return date;
  });
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  let theatreId: unknown;
  let bookingCinemaId: string | undefined;
  for (const date of dates) {
    const url = `${sourceUrl}?day=${date}`;
    const page = date === first.selectedDay ? initial : await read(url);
    if (selector(page).selectedDay !== date) fail();
    const theatres = page.all
      .filter((node) => node[3].theatre !== undefined)
      .map((node) => object(node[3].theatre));
    if (
      theatres.length !== 1 ||
      theatres[0]!.slug !== mapping ||
      theatres[0]!.is_closed !== false
    )
      fail();
    const theatre = theatres[0]!;
    if (
      typeof theatre.id !== "number" ||
      !Number.isSafeInteger(theatre.id) ||
      theatre.id <= 0 ||
      (theatreId !== undefined && theatreId !== theatre.id)
    )
      fail();
    theatreId = theatre.id;
    const roots = page.all.filter(
      (node) =>
        typeof node[2] === "string" &&
        node[2].startsWith(`${date}-`) &&
        node[3].id === node[2].slice(11),
    );
    if (!roots.length) fail();
    for (const root of roots) {
      const slug = string(root[3].id);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) fail();
      const nodes = page.nodes(root);
      const titleNodes = nodes.filter((node) => node[1] === "h2");
      if (titleNodes.length !== 1) fail();
      const name = string(plainText(string(titleNodes[0]![3].children)));
      const links = nodes.filter(
        (node) =>
          typeof node[3].href === "string" &&
          node[3].href.includes("/acquista/"),
      );
      if (!links.length) continue; // Public page also lists films without sessions on this day.
      const overview = nodes.find(
        (node) => node[3]["data-slot"] === "safe-html",
      )?.[3].dangerouslySetInnerHTML;
      const poster = nodes.find((node) => node[3].role === "img")?.[3].style;
      const background = poster ? object(poster).backgroundImage : undefined;
      const posterUrl =
        typeof background === "string"
          ? /^url\("([^"\n]+)"\)$/.exec(background)?.[1]
          : undefined;
      const sourceMetadata = {
        sourceUrl,
        fetchedAt,
        theatreId,
        filmUrl: `${origin}/film/${slug}`,
        fallback: movieFallback(
          {
            overview: overview ? object(overview).__html : undefined,
            posterUrl,
          },
          origin,
        ),
      };
      const previous = movies.get(slug);
      if (previous && previous.name !== name) fail();
      movies.set(slug, {
        cinemaId,
        provider: "UciItalia",
        providerFilmId: slug,
        name,
        sourceMetadata,
      });
      for (const link of links) {
        const href = string(link[3].href);
        const match =
          /^\/movies\/([a-z0-9-]+)\/acquista\/([1-9]\d*)\/([1-9]\d*)\/([1-9]\d*)$/.exec(
            href,
          );
        if (match?.[1] !== slug) return fail();
        if (bookingCinemaId && bookingCinemaId !== match[2]) fail();
        bookingCinemaId = match[2]!;
        const time = string(link[3].children);
        if (!/^\d{2}:\d{2}$/.test(time)) fail();
        const sessionId = `${bookingCinemaId}:${match[4]!}`;
        const group = nodes.find(
          (node) =>
            typeof node[3].className === "string" &&
            node[3].className.includes("border-b-gray-3") &&
            page.nodes(node).includes(link),
        );
        const header =
          group &&
          page
            .nodes(group)
            .find(
              (node) =>
                typeof node[3].className === "string" &&
                node[3].className.includes("gap-6"),
            );
        const tags = header
          ? page
              .nodes(header)
              .flatMap((node) => {
                const children: unknown = node[3].children;
                if (typeof children === "string") return [children];
                return Array.isArray(children) &&
                  children.every(
                    (child: unknown) =>
                      typeof child === "string" && !child.startsWith("$"),
                  )
                  ? [children.join("")]
                  : [];
              })
              .filter((tag) => tag !== "$undefined")
          : [];
        const showing = {
          cinemaId,
          provider: "UciItalia",
          providerFilmId: slug,
          providerSessionId: sessionId,
          movieName: name,
          dateTime: localTime(date, time),
          bookingUrl: `${origin}${href}`,
          showingAdditionalData: [...new Set(tags)],
          sourceMetadata: {
            sourceUrl: url,
            fetchedAt,
            theatreId,
            bookingCinemaId,
            variantFilmId: match[3],
            nativeSessionId: match[4],
            timezone: "Europe/Rome",
          },
        };
        const previous = showings.get(sessionId);
        if (previous && JSON.stringify(previous) !== JSON.stringify(showing))
          fail();
        showings.set(sessionId, showing);
      }
    }
  }
  if (!showings.size) fail();
  // The public guide hides expired/unavailable controls. Even fetching every
  // advertised day cannot establish a complete authoritative replacement window.
  return {
    provider: "UciItalia",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
};
