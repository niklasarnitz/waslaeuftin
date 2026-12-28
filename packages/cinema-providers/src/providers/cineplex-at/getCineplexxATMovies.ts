import { ArrayHelper } from "@ainias42/js-helper";
import { load } from "cheerio";
import moment from "moment-timezone";
import { Xior } from "xior";

import type { CineplexxATMovie } from "@waslaeuftin/cinema-providers/internal/providers/cineplex-at/types/CineplexxATMovie";
import type { RawProviderShowing } from "@waslaeuftin/cinema-providers/internal/RawProviderShowing";
import { MovieIdentityEvidenceSchema } from "@waslaeuftin/validators";

export const getCineplexxATMovies = async (
  cinemaId: number,
  cineplexxATCinemaId: string,
) => {
  const xiorInstance = Xior.create();

  const { data: availableDates } = await xiorInstance.get<string[]>(
    "https://app.cineplexx.at/api/v2/movies/filters/dates/list?location=all",
  );
  if (
    !Array.isArray(availableDates) ||
    availableDates.some(
      (date) =>
        typeof date !== "string" ||
        !moment(date, moment.ISO_8601, true).isValid(),
    )
  )
    throw new Error("Invalid Cineplexx AT programme dates");

  const data = (
    await Promise.all(
      availableDates.flatMap((date) =>
        xiorInstance.get<CineplexxATMovie[]>(
          `https://app.cineplexx.at/api/v1/cinemasweb/${cineplexxATCinemaId}/movies?date=${moment.tz(date, "Europe/Vienna").format("YYYY-MM-DD")}`,
        ),
      ),
    )
  ).flatMap((r) => r.data);

  if (!data) {
    throw new Error("Could not load Cineplexx AT movies");
  }

  return parseCineplexxATMovies(cinemaId, data, availableDates);
};

const plain = (value: unknown): string | undefined =>
  typeof value === "string"
    ? load(value).text().trim() || undefined
    : undefined;
const media = (value: unknown): string | undefined => {
  try {
    const url = new URL(typeof value === "string" ? value : "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

export const parseCineplexxATMovies = (
  cinemaId: number,
  data: CineplexxATMovie[],
  availableDates: string[] = [],
) => {
  const movies = data.map((movie) => {
    const candidates = {
      originalTitle: movie.titleOriginalCalculated,
      director: Array.isArray(movie.directors)
        ? movie.directors
            .filter((name) => typeof name === "string")
            .map((name) => name.trim())
            .filter(Boolean)
            .join(" / ") || plain(movie.director)
        : plain(movie.director),
      cast: Array.isArray(movie.actors)
        ? movie.actors
            .filter((name) => typeof name === "string")
            .map((name) => name.trim())
            .filter(Boolean)
        : undefined,
      runtimeMinutes: movie.runTime,
      // This is the Austrian catalogue date, not a German theatrical release.
      catalogReleaseDate:
        typeof movie.startDate === "string" &&
        moment(movie.startDate, "YYYY-MM-DD", true).isValid()
          ? movie.startDate
          : undefined,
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
    // Preserve source spelling and whitespace until the resolver normalizes it.
    if (evidence.originalTitle)
      evidence.originalTitle = movie.titleOriginalCalculated;
    const fallback = Object.fromEntries(
      Object.entries({
        overview:
          plain(movie.descriptionCalculated) ||
          plain(movie.synopsis) ||
          plain(movie.shortSynopsis),
        posterUrl: media(movie.posterImage),
        trailerUrl: movie.trailers
          ?.map((trailer) => media(trailer.videoUrl))
          .find(Boolean),
        genres: Array.isArray(movie.genres)
          ? movie.genres.map(plain).filter(Boolean).join(", ") || undefined
          : undefined,
        certification: plain(movie.rating),
      }).filter(([, value]) => value !== undefined),
    );
    return {
      name: movie.title ?? movie.titleCalculated,
      cinemaId,
      provider: "CineplexxAT",
      providerFilmId: movie.id,
      ...(Object.keys(evidence).length ? { evidence } : {}),
      ...(Object.keys(fallback).length ? { sourceMetadata: { fallback } } : {}),
    };
  });

  const showings = data.map((movie, index) =>
    movie.sessions.map(
      (s) =>
        ({
          dateTime: moment(s.showtime).toDate(),
          bookingUrl: `https://cineplexx.at/purchase/wizard/${s.id}/tickets`,
          showingAdditionalData: Array.from(
            new Set(
              ArrayHelper.noUndefined([
                s.screenName,
                ...(s.attributes?.map((attribute) => attribute.shortName) ??
                  []),
                ...(Array.isArray(s.conceptAttributesNames)
                  ? s.conceptAttributesNames
                  : [s.conceptAttributesNames]),
                typeof s.isAllocatedSeating === "boolean"
                  ? s.isAllocatedSeating
                    ? "Zugewiesene Sitzplätze"
                    : "Freie Platzwahl"
                  : undefined,
                ...ArrayHelper.noUndefined(
                  s.technologies.flatMap((t) => t.map((n) => n)),
                ),
              ])
                .filter(
                  (value): value is string =>
                    typeof value === "string" && Boolean(value.trim()),
                )
                .map((value) => plain(value)!)
                .filter(Boolean),
            ),
          ),
          cinemaId,
          movieName: movies[index]!.name,
          provider: movies[index]!.provider,
          providerFilmId: movies[index]!.providerFilmId,
          providerSessionId: s.id,
          evidence: movies[index]!.evidence,
        }) satisfies RawProviderShowing,
    ),
  );

  return {
    provider: "CineplexxAT",
    completeCinemaPrograms: availableDates.map((date) => ({
      cinemaId,
      from: moment.tz(date, "Europe/Vienna").startOf("day").toDate(),
      to: moment
        .tz(date, "Europe/Vienna")
        .startOf("day")
        .add(1, "day")
        .toDate(),
    })),
    movies,
    showings,
  };
};
