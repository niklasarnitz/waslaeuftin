import type { Search } from "@waslaeuftin/helpers/savedSearch";
import { programmeTitle } from "@waslaeuftin/api/internal/publicProgramme";
import {
  getScheduleTimeZone,
  getScheduleWeekFilter,
} from "@waslaeuftin/api/internal/scheduleDay";
import {
  isShowingMatchingFilters,
  normalizeMovieTitle,
} from "@waslaeuftin/core";
import { db } from "@waslaeuftin/db/client";

export { searchSchema, type Search } from "@waslaeuftin/helpers/savedSearch";

// Discovery collapses identical variants to their first start. Searches need
// every slot: a later one may be the only one after the selected hour.
export async function searchMatches(search: Search, now: Date) {
  const title = {
    contains: search.title.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  };
  const slots = await db.showing.findMany({
    where: {
      cinemaId: { in: search.cinemaIds },
      ...getScheduleWeekFilter(now),
      ...(search.title && {
        AND: {
          OR: [
            { movie: { name: title } },
            {
              cinema: {
                country: {
                  in: ["UNITED_KINGDOM", "IRELAND", "DENMARK", "ITALY"],
                },
              },
              rawMovieName: title,
            },
          ],
        },
      }),
    },
    select: {
      id: true,
      dateTime: true,
      rawMovieName: true,
      showingAdditionalData: true,
      movieId: true,
      movie: { select: { name: true } },
      cinema: {
        select: { name: true, country: true, city: { select: { slug: true } } },
      },
    },
    orderBy: [{ dateTime: "asc" }, { id: "asc" }],
  });
  const cache = new Map<string, string[]>();
  return slots.flatMap(
    ({
      id,
      dateTime,
      movieId,
      movie,
      cinema,
      rawMovieName,
      showingAdditionalData,
    }) => {
      let tags = cache.get(rawMovieName);
      if (!tags) {
        tags = search.selectedTags.length
          ? normalizeMovieTitle(rawMovieName).tags
          : [];
        cache.set(rawMovieName, tags);
      }
      if (
        !isShowingMatchingFilters(
          dateTime,
          [...tags, ...showingAdditionalData],
          search,
          getScheduleTimeZone(cinema.country),
        )
      )
        return [];
      return [
        {
          id,
          dateTime,
          movieId,
          name: programmeTitle(cinema.country, rawMovieName, movie.name),
          cinema: cinema.name,
          slug: cinema.city.slug,
          timeZone: getScheduleTimeZone(cinema.country),
        },
      ];
    },
  );
}
