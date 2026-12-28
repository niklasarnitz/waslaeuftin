import type { TypedDocumentNode } from "@apollo/client";
import { ApolloClient, gql, HttpLink, InMemoryCache } from "@apollo/client";
import { ServerError } from "@apollo/client/errors";
import { RetryLink } from "@apollo/client/link/retry";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import type { ScreeningMovie } from "@waslaeuftin/cinema-providers/internal/providers/screeningMovie";
import { screeningMovieDetails } from "@waslaeuftin/cinema-providers/internal/providers/screeningMovie";

interface CineplexScreeningsResponse {
  screenedMovies: {
    id: string;
    movie: (ScreeningMovie & {
      id?: string | null;
      title: string;
      duration?: number | null;
      credits?:
        | ({
            department?: string | null;
            role?: string | null;
            person?: { fullName?: string | null } | null;
          } | null)[]
        | null;
      screenings: {
        cinema: {
          id: string;
        };
        onlineTicketingId: string;
        datetime: string;
        auditoriumName: string;
        attributes: {
          label: string | null;
        }[];
      }[];
    })[];
  }[];
}

const client = new ApolloClient({
  link: new RetryLink({
    delay: (attempt) => 1000 * 2 ** (attempt - 1),
    attempts: (attempt, operation, error) => {
      if (!ServerError.is(error)) return false;

      const retry = [502, 503, 504].includes(error.statusCode) && attempt < 3;
      const details = {
        cinemas: operation.getContext().cinemas as unknown,
        status: error.statusCode,
        attempt,
        retryInMs: retry ? 1000 * 2 ** (attempt - 1) : null,
        server: error.response.headers.get("server"),
        via: error.response.headers.get("via"),
        requestId: error.response.headers.get("x-request-id"),
        cfRay: error.response.headers.get("cf-ray"),
      };
      if (retry) {
        console.warn("[Cineplex] API request failed; retrying", details);
      } else {
        console.error("[Cineplex] API request failed; giving up", details);
      }
      return retry;
    },
  }).concat(
    new HttpLink({
      uri: "https://graphql-api.app.cineplex.de",
    }),
  ),
  cache: new InMemoryCache(),
});

const getQuery = (
  cineplexCinemaIds: string[],
  from: Date,
  to: Date,
): TypedDocumentNode<CineplexScreeningsResponse> =>
  gql`
    query {
      screenedMovies(
        cinemaIds: [${cineplexCinemaIds.map((cinemaId) => `"${cinemaId}"`).join(", ")}]
        from: "${from.toISOString()}"
        to: "${to.toISOString()}"
      ) {
        id
        movie {
          id
          title
          duration
          synopsis
          poster
          genres
          ageRating
          youtubeTrailerId
          trailers { hostingProvider externalId }
          actors: credits(departments: [ACTING]) { person { fullName } }
          credits(departments: [DIRECTING]) {
            department
            role
            person {
              fullName
            }
          }
          screenings(cinemaIds: [${cineplexCinemaIds.map((id) => JSON.stringify(id)).join(", ")}], after: "${from.toISOString()}", before: "${to.toISOString()}") {
            cinema {
              id
            }
            onlineTicketingId
            datetime
            auditoriumName
            attributes {
              label
            }
          }
        }
      }
    }
  `;

export const getCineplexMovies = async (
  cinemas: {
    cinemaId: number;
    cineplexCinemaId: string;
  }[],
): Promise<ProviderCatalog> => {
  const from = moment().subtract(1, "day").toDate();
  const to = moment().add(10, "days").toDate();
  const { data } = await client.query({
    fetchPolicy: "no-cache",
    query: getQuery(
      cinemas.map((cinema) => cinema.cineplexCinemaId),
      from,
      to,
    ),
    context: { cinemas },
  });

  if (!data) {
    throw new Error("Could not load Cineplex screenings");
  }

  const cinemaIds = new Map(
    cinemas.map((c) => [c.cineplexCinemaId, c.cinemaId]),
  );

  const showings = data.screenedMovies
    .map((screenedMovie) => screenedMovie.movie)
    .flat()
    .map((movie) => {
      const director = (Array.isArray(movie.credits) ? movie.credits : [])
        .filter(
          (credit) =>
            credit?.department === "DIRECTING" &&
            typeof credit.role === "string" &&
            /^(?:Regie|Director)$/i.test(credit.role.trim()),
        )
        .map((credit) => credit?.person?.fullName)
        .filter(
          (name): name is string => typeof name === "string" && !!name.trim(),
        )
        .map((name) => name.trim())
        .join(", ");
      const details = screeningMovieDetails(movie);
      const evidence = {
        ...details.evidence,
        ...(director ? { director } : {}),
        ...(typeof movie.duration === "number" &&
        Number.isSafeInteger(movie.duration) &&
        movie.duration > 0
          ? { runtimeMinutes: movie.duration }
          : {}),
      };
      // The filter applies to screenedMovies, not to all nested screenings.
      return movie.screenings.flatMap((screening) => {
        const cinemaId = cinemaIds.get(screening.cinema.id);
        if (cinemaId === undefined) return [];
        return [
          {
            cinemaId,
            movieName: movie.title,
            provider: "Cineplex",
            sourceMetadata: { fallback: details.fallback },
            providerSessionId: screening.onlineTicketingId || undefined,
            providerFilmId:
              typeof movie.id === "string" && movie.id.trim()
                ? movie.id
                : undefined,
            ...(Object.keys(evidence).length ? { evidence } : {}),
            dateTime: moment(screening.datetime).toDate(),
            bookingUrl: screening.onlineTicketingId
              ? `https://buchung.cineplex.de/checkout/${screening.onlineTicketingId}init`
              : null,
            showingAdditionalData: [
              screening.auditoriumName,
              ...screening.attributes
                .map((attribute) => attribute.label)
                .filter(Boolean),
            ].filter((v): v is string => typeof v === "string" && v.length > 0),
          },
        ];
      });
    })
    .flat();

  const observed = new Set(showings.map((row) => row.cinemaId));
  if (
    data.screenedMovies.length &&
    cinemas.some((c) => !observed.has(c.cinemaId))
  )
    throw new Error("No Cineplex screenings for a requested cinema");

  const movies = showings.flatMap((showing) => ({
    name: showing.movieName,
    cinemaId: showing.cinemaId,
    provider: showing.provider,
    providerFilmId: showing.providerFilmId,
    sourceMetadata: showing.sourceMetadata,
    ...(showing.evidence ? { evidence: showing.evidence } : {}),
  }));

  return {
    provider: "Cineplex",
    completeCinemaPrograms: cinemas.map((cinema) => ({
      cinemaId: cinema.cinemaId,
      from,
      to,
    })),
    movies,
    showings: showings.map(({ sourceMetadata: _metadata, ...slot }) => slot),
  };
};
