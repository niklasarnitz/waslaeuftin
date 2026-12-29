import type { URecord } from "@ainias42/js-helper";
import { ArrayHelper } from "@ainias42/js-helper";
import { load } from "cheerio";
import moment from "moment-timezone";
import xior from "xior";

import {
  type CineStarAttribute,
  type CineStarEventType,
} from "@waslaeuftin/cinema-providers/internal/providers/cinestar/CinestarTypes";
import { MovieIdentityEvidenceSchema } from "@waslaeuftin/validators";

const parseCineStarDateTime = (dateTime: string): Date => {
  const normalizedDateTime = dateTime.replace(/\s+(?:CET|CEST)$/, "");
  const parsedDateTime = moment.tz(
    normalizedDateTime,
    "YYYY-MM-DD HH:mm",
    true,
    "Europe/Berlin",
  );

  if (!parsedDateTime.isValid()) {
    throw new Error(`Invalid CineStar showtime datetime: ${dateTime}`);
  }

  return parsedDateTime.toDate();
};

const text = (value: unknown): string | undefined =>
  typeof value === "string"
    ? load(value).text().trim() || undefined
    : undefined;
const https = (value: unknown): string | undefined => {
  try {
    const url = new URL(typeof value === "string" ? value : "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};
const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((name: unknown) =>
        typeof name === "string" && name.trim() ? [name.trim()] : [],
      )
    : [];

// Cache only optional film details, never programmes. Four workers bound fan-out.
export const createCineStarClient = (
  request: (url: string) => Promise<unknown> = async (url) =>
    (await xior.get<unknown>(url, { timeout: 10000 })).data,
) => {
  const cache = new Map<
    number,
    { expires: number; value: Record<string, unknown> }
  >();
  return async (
    cinemaId: number,
    cinestarCinemaId: number,
    enrichMovies = true,
  ) => {
    const rawAttributes = (await request(
      "https://www.cinestar.de/api/attribute",
    )) as CineStarAttribute[];

    if (!rawAttributes) {
      throw new Error("Could not load CineStar attributes");
    }

    const attributes: URecord<string, CineStarAttribute> = {};
    for (const attribute of rawAttributes) {
      if (attribute.name && attribute.name.length > 0) {
        attributes[attribute.id] = attribute;
      }
    }

    const data = (await request(
      `https://www.cinestar.de/api/cinema/${cinestarCinemaId}/show/`,
    )) as CineStarEventType[];

    if (!data) {
      throw new Error("Could not load CineStar movies");
    }

    const cinemas = await request("https://www.cinestar.de/api/cinema/").catch(
      () => undefined,
    );
    const cinema = Array.isArray(cinemas)
      ? (
          cinemas as {
            id: number;
            cinemaNumber: number;
            ticketingLink: string;
          }[]
        ).find((item) => item?.id === cinestarCinemaId)
      : undefined;
    const details = new Map<number, Record<string, unknown>>();
    const ids = [
      ...new Set(
        data
          .filter(
            (movie) =>
              movie._type === "movie" &&
              Number.isSafeInteger(movie.movie) &&
              movie.movie > 0,
          )
          .map((movie) => movie.movie),
      ),
    ];
    if (enrichMovies)
      await Promise.all(
        Array.from({ length: Math.min(4, ids.length) }, async () => {
          for (let id = ids.pop(); id !== undefined; id = ids.pop()) {
            let entry = cache.get(id);
            if (!entry || entry.expires <= Date.now()) {
              const result = await request(
                `https://www.cinestar.de/api/movie/${id}/`,
              ).catch(() => undefined);
              // Never cache a failure: the next programme must retry it.
              if (
                !result ||
                typeof result !== "object" ||
                !("id" in result) ||
                result.id !== id
              )
                continue;
              entry = {
                expires: Date.now() + 60 * 60 * 1000,
                value: result,
              };
              cache.delete(id);
              cache.set(id, entry);
              if (cache.size > 256) cache.delete(cache.keys().next().value!);
            }
            details.set(id, entry.value);
          }
        }),
      );
    const movies = data.map((movie) => {
      const detail =
        movie._type === "movie" ? details.get(movie.movie) : undefined;
      const stars = detail?.unmappedStars as
        { directors?: unknown; casts?: unknown } | undefined;
      const year =
        typeof detail?.productionYear === "string" &&
        /^\d{4}$/.test(detail.productionYear)
          ? Number(detail.productionYear)
          : detail?.productionYear;
      const candidates = {
        originalTitle: text(detail?.ovTitle),
        productionYear: year,
        // May be a revival. Only TMDB can corroborate a theatrical opening.
        catalogReleaseDate:
          typeof detail?.startDate === "string"
            ? detail.startDate.replace(/\s+CES?T$/, "")
            : undefined,
        runtimeMinutes: detail?.duration,
        director: names(stars?.directors).join(" / ") || undefined,
        cast: names(stars?.casts).length ? names(stars?.casts) : undefined,
      };
      const evidence = MovieIdentityEvidenceSchema.parse(
        Object.fromEntries(
          Object.entries(candidates).filter(
            ([key, value]) =>
              value !== undefined &&
              MovieIdentityEvidenceSchema.partial().safeParse({ [key]: value })
                .success,
          ),
        ),
      );
      const fallback = Object.fromEntries(
        Object.entries({
          overview: text(detail?.teaser),
          posterUrl: https(movie.poster),
          genres:
            names(movie.genres).map(text).filter(Boolean).join(", ") ||
            undefined,
          certification:
            typeof detail?.fsk === "number" &&
            Number.isInteger(detail.fsk) &&
            detail.fsk >= 0
              ? `FSK ${detail.fsk}`
              : undefined,
        }).filter(([, value]) => value !== undefined),
      );
      return {
        name: movie.title,
        cinemaId,
        provider: "CineStar",
        providerFilmId: movie.movie > 0 ? String(movie.movie) : undefined,
        ...(Object.keys(evidence).length ? { evidence } : {}),
        ...(movie._type === "movie" && movie.movie > 0 && !detail
          ? { evidenceUnavailable: true }
          : {}),
        ...(Object.keys(fallback).length
          ? { sourceMetadata: { fallback } }
          : {}),
      };
    });

    const showings = data.map((movie, index) =>
      movie.showtimes.map((showtime) => ({
        // Without this cinema's directory entry its ticket link is unknown.
        ...(!cinema &&
        showtime.cinema === cinestarCinemaId &&
        showtime.system === "vista" &&
        /^\d+$/.test(showtime.systemId)
          ? { keepBookingUrlSuffix: `&movieSessionId=${showtime.systemId}` }
          : {}),
        cinemaId,
        movieName: movie.title,
        provider: movies[index]!.provider,
        providerFilmId: movies[index]!.providerFilmId,
        evidence: movies[index]!.evidence,
        providerSessionId: showtime.id ? String(showtime.id) : undefined,
        dateTime: parseCineStarDateTime(showtime.datetime),
        bookingUrl:
          cinema &&
          showtime.cinema === cinestarCinemaId &&
          showtime.system === "vista" &&
          /^\d+$/.test(showtime.systemId) &&
          Number.isSafeInteger(cinema.cinemaNumber) &&
          cinema.cinemaNumber > 0 &&
          cinema.ticketingLink ===
            `https://webticketing3.cinestar.de/?cinemaId=${cinema.cinemaNumber}&movieSessionId=%SYSTEM_SESSION_ID%`
            ? cinema.ticketingLink.replace(
                "%SYSTEM_SESSION_ID%",
                showtime.systemId,
              )
            : null,
        showingAdditionalData: ArrayHelper.noUndefined(
          showtime.attributes.map(
            (attribute) => attributes[attribute]?.name || attribute,
          ),
        ).filter(
          (name): name is string => typeof name === "string" && name.length > 0,
        ),
      })),
    );

    return {
      provider: "CineStar",
      completeCinemaPrograms: [{ cinemaId, from: new Date() }],
      movies,
      showings,
    };
  };
};

export const getCineStarMovies = createCineStarClient();
