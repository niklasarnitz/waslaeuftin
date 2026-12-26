import type { TypedDocumentNode } from "@apollo/client";
import { ApolloClient, gql, HttpLink, InMemoryCache } from "@apollo/client";
import moment from "moment-timezone";

import type { KinoHeldCinemasMetadata } from "@waslaeuftin/db";
import { getKinoHeldBookingUrl } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/getKinoHeldBookingUrl";
import { FETCH_SHOW_GROUPS_FOR_CINEMA } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/kinoHeld_FETCH_SHOW_GROUPS_FOR_CINEMA";
import { type ShowGroup } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/ShowGroup";

const httpLink = new HttpLink({
  uri: "https://next-live.kinoheld.de/graphql",
});

const client = new ApolloClient({
  link: httpLink,
  cache: new InMemoryCache(),
});

interface CinemaAuditoriumCountResponse {
  cinema: {
    auditoriums: {
      data: { id: string }[];
    };
  } | null;
}

interface CinemaAuditoriumCountVariables {
  cinemaId: string;
}

const FETCH_CINEMA_AUDITORIUM_COUNT = gql`
  query FetchCinemaAuditoriumCount($cinemaId: ID) {
    cinema(id: $cinemaId) {
      auditoriums {
        data {
          id
        }
      }
    }
  }
` as TypedDocumentNode<
  CinemaAuditoriumCountResponse,
  CinemaAuditoriumCountVariables
>;

const auditoriumCache = new Map<string, Promise<boolean>>();
const MAX_CACHE_SIZE = 100;

async function getCinemaHasMultipleAuditoriums(
  centerId: string,
): Promise<boolean> {
  if (auditoriumCache.has(centerId)) {
    return auditoriumCache.get(centerId)!;
  }

  const promise = client
    .query({
      query: FETCH_CINEMA_AUDITORIUM_COUNT,
      variables: { cinemaId: centerId },
    })
    .then(({ data }) => {
      return (data?.cinema?.auditoriums?.data?.length ?? 0) > 1;
    })
    .catch((error) => {
      auditoriumCache.delete(centerId);
      throw error;
    });

  if (auditoriumCache.size >= MAX_CACHE_SIZE) {
    const firstKey = auditoriumCache.keys().next().value;
    if (firstKey) {
      auditoriumCache.delete(firstKey);
    }
  }

  auditoriumCache.set(centerId, promise);
  return promise;
}

export async function getKinoHeldMoviesInner(
  metadata: KinoHeldCinemasMetadata,
  page = 1,
  allData: ShowGroup[] = [],
): Promise<ShowGroup[]> {
  if (page > 1000)
    throw new Error("KinoHeld show-group pagination did not finish");
  const { data } = await client.query({
    fetchPolicy: "no-cache",
    query: FETCH_SHOW_GROUPS_FOR_CINEMA,
    variables: {
      cinemaId: metadata.centerId,
      first: 100,
      page,
    },
  });

  if (
    !Array.isArray(data?.showGroups?.data) ||
    typeof data.showGroups.paginatorInfo?.hasMorePages !== "boolean"
  ) {
    throw new Error("Could not load KinoHeld show groups");
  }

  const newData = allData.concat(data.showGroups.data);
  if (data.showGroups.paginatorInfo.hasMorePages) {
    return await getKinoHeldMoviesInner(metadata, page + 1, newData);
  } else {
    return newData;
  }
}

export async function getKinoHeldMovies(
  cinemaId: number,
  metadata: KinoHeldCinemasMetadata,
) {
  const [movies, hasMultipleAuditoriums] = await Promise.all([
    getKinoHeldMoviesInner(metadata),
    getCinemaHasMultipleAuditoriums(metadata.centerId),
  ]);

  const transformedMovies = movies.map((movie) => {
    // Reject the entire fetch: skipping broken records would still let callers
    // mark this cinema fresh and withdraw sessions from an incomplete programme.
    if (
      !movie ||
      typeof movie.movie?.title !== "string" ||
      !movie.movie.title.trim() ||
      !Array.isArray(movie.shows?.data)
    ) {
      throw new Error("Incomplete KinoHeld show group");
    }
    const film = movie.movie;
    const productionYear =
      typeof film.productionYear === "string" &&
      /^\d{4}$/.test(film.productionYear.trim())
        ? Number(film.productionYear)
        : undefined;
    const director = (Array.isArray(film.directors) ? film.directors : [])
      .map((person) => person?.name)
      .filter(
        (name): name is string => typeof name === "string" && !!name.trim(),
      )
      .map((name) => name.trim())
      .join(", ");
    const youtubeTrailerIds = Array.from(
      new Set(
        (Array.isArray(film.trailers) ? film.trailers : []).flatMap(
          (trailer) => {
            const id = trailer?.remoteVideoId;
            return trailer?.format === "YOUTUBE" &&
              typeof id === "string" &&
              id.length === 11 &&
              /^[A-Za-z0-9_-]{11}$/.test(id)
              ? [id]
              : [];
          },
        ),
      ),
    );
    const evidence = {
      ...(productionYear && productionYear >= 1800 && productionYear <= 2100
        ? { productionYear }
        : {}),
      ...(typeof film.titleOriginal === "string" && film.titleOriginal.trim()
        ? { originalTitle: film.titleOriginal.trim() }
        : {}),
      ...(director ? { director } : {}),
      ...(typeof film.duration === "number" &&
      Number.isSafeInteger(film.duration) &&
      film.duration > 0
        ? { runtimeMinutes: film.duration }
        : {}),
      ...(youtubeTrailerIds.length ? { youtubeTrailerIds } : {}),
    };
    const identity = {
      provider: "KinoHeld",
      providerFilmId:
        typeof film.id === "string" && film.id.trim() ? film.id : undefined,
      ...(Object.keys(evidence).length ? { evidence } : {}),
    };
    const showings = movie.shows.data.map((showing) => {
      if (
        !showing ||
        typeof showing.beginning !== "string" ||
        !showing.beginning.trim() ||
        !moment(showing.beginning, moment.ISO_8601, true).isValid() ||
        typeof showing.urlSlug !== "string" ||
        !showing.urlSlug.trim() ||
        typeof movie.cinema?.urlSlug !== "string" ||
        !movie.cinema.urlSlug.trim() ||
        typeof movie.cinema.city?.urlSlug !== "string" ||
        !movie.cinema.city.urlSlug.trim()
      ) {
        throw new Error("Incomplete KinoHeld showing");
      }
      const showingAdditionalData = Array.from(
        new Set([
          ...(showing?.flags?.map((flag) => flag?.name ?? "") ?? []),
          ...(hasMultipleAuditoriums ? [showing?.auditorium?.name ?? ""] : []),
        ]),
      ).filter((item) => item !== "");

      return {
        ...identity,
        providerSessionId: showing?.id || showing?.urlSlug || undefined,
        dateTime: moment(showing.beginning, moment.ISO_8601, true).toDate(),
        bookingUrl: getKinoHeldBookingUrl(movie, showing),
        showingAdditionalData,
      };
    });

    return {
      name: movie.movie.title,
      cinemaId,
      ...identity,
      showings,
    };
  });

  return {
    provider: "KinoHeld",
    // showGroups is paginated above; shows is an unpaginated ShowListWrapper.
    completeCinemaPrograms: transformedMovies.some(
      (movie) => movie.showings.length > 0,
    )
      ? [{ cinemaId, from: new Date() }]
      : [],
    movies: transformedMovies.flatMap((movie) => ({
      name: movie.name,
      cinemaId,
      provider: movie.provider,
      providerFilmId: movie.providerFilmId,
      ...(movie.evidence ? { evidence: movie.evidence } : {}),
    })),
    showings: transformedMovies.flatMap((movie) =>
      movie.showings.flatMap((showing) => ({
        ...showing,
        cinemaId,
        movieName: movie.name,
      })),
    ),
  };
}
