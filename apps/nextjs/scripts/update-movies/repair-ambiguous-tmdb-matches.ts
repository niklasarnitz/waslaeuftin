import {
  extractYear,
  normalizeForComparison,
  normalizeMovieTitle,
} from "@waslaeuftin/core";
import { db } from "@waslaeuftin/db/client";
import { MovieIdentityEvidenceSchema } from "@waslaeuftin/validators";

// These mappings correct verified title collisions, not all showings of the
// source films. Explicit source release years and other titles are preserved.
const repairs = [
  {
    title: "Terminator 2",
    sourceTmdbId: 66664,
    targetTmdbId: 280,
    targetYear: 1991,
  },
  {
    title: "Vaterland",
    sourceTmdbId: 11248,
    targetTmdbId: 1437696,
    targetYear: 2026,
  },
];
async function repair(
  client: Pick<typeof db, "movie" | "showing">,
  apply: boolean,
) {
  for (const mapping of repairs) {
    const movies = await client.movie.findMany({
      where: {
        tmdbMovieId: { in: [mapping.sourceTmdbId, mapping.targetTmdbId] },
      },
      include: { tmdbMetadata: true, showings: true },
    });
    const source = movies.find(
      (movie) => movie.tmdbMovieId === mapping.sourceTmdbId,
    );
    const target = movies.find(
      (movie) => movie.tmdbMovieId === mapping.targetTmdbId,
    );
    const sourceYear = extractYear(source?.tmdbMetadata?.releaseDate ?? "");
    if (
      !source ||
      !sourceYear ||
      !target?.tmdbMetadata ||
      !target.coverUrl ||
      source.canonicalKey !== `tmdb:${mapping.sourceTmdbId}` ||
      target.canonicalKey !== `tmdb:${mapping.targetTmdbId}` ||
      extractYear(target.tmdbMetadata.releaseDate ?? "") !== mapping.targetYear
    ) {
      throw new Error(
        `Missing or unexpected stored metadata for ${mapping.title}`,
      );
    }

    const targetMetadata = target.tmdbMetadata;
    const heldShowingIds: number[] = [];
    const showings = source.showings.filter((showing) => {
      const title = normalizeForComparison(
        normalizeMovieTitle(showing.rawMovieName).normalizedTitle,
      );
      const year = extractYear(
        showing.rawMovieName.match(/\((?:19|20)\d{2}\)/)?.[0] ?? "",
      );
      if (
        title !== normalizeForComparison(mapping.title) ||
        (year && year !== mapping.targetYear)
      )
        return false;
      const parsed = MovieIdentityEvidenceSchema.strict().safeParse(
        showing.sourceEvidence ?? {},
      );
      const evidence = parsed.success ? parsed.data : null;
      // A verified title mapping is not authority to discard structured source
      // evidence. Unknown/malformed claims or claims we cannot corroborate
      // from stored metadata must be reviewed without network lookups.
      const targetTitles = [
        targetMetadata.title,
        targetMetadata.originalTitle,
      ].map(normalizeForComparison);
      if (
        !evidence ||
        (evidence.productionYear &&
          evidence.productionYear !== mapping.targetYear) ||
        (evidence.tmdbId && evidence.tmdbId !== mapping.targetTmdbId) ||
        (evidence.originalTitle &&
          !targetTitles.includes(
            normalizeForComparison(evidence.originalTitle),
          )) ||
        (evidence.runtimeMinutes &&
          (!targetMetadata.runtime ||
            Math.abs(evidence.runtimeMinutes - targetMetadata.runtime) > 5)) ||
        evidence.director ||
        evidence.directorAlternatives?.length ||
        evidence.officialTitleAliases?.length ||
        evidence.youtubeTrailerIds?.length ||
        evidence.germanTheatricalReleaseDate ||
        evidence.edition
      ) {
        heldShowingIds.push(showing.id);
        return false;
      }
      return true;
    });
    const targetSlots = new Set(
      target.showings.map((showing) =>
        JSON.stringify([
          showing.cinemaId,
          showing.dateTime.toISOString(),
          showing.providerSessionId,
        ]),
      ),
    );
    if (
      showings.some((showing) =>
        targetSlots.has(
          JSON.stringify([
            showing.cinemaId,
            showing.dateTime.toISOString(),
            showing.providerSessionId,
          ]),
        ),
      )
    ) {
      throw new Error(
        `Duplicate target showings for ${mapping.title}; refusing to delete or merge records`,
      );
    }

    // Remove the incorrect title-only alias so future imports use the repaired
    // target. The old film remains available through its explicit release year.
    const sourceNormalizedTitle = `${source.tmdbMetadata?.title ?? source.name} (${sourceYear})`;
    console.info(
      JSON.stringify({
        mode: apply ? "apply" : "dry-run",
        title: mapping.title,
        sourceMovieId: source.id,
        targetMovieId: target.id,
        showingsToMove: showings.length,
        showingIdsToMove: showings.map((showing) => showing.id),
        sourceEvidence: source.showings.map((showing) => ({
          showingId: showing.id,
          rawMovieName: showing.rawMovieName,
          providerSessionId: showing.providerSessionId,
          evidence: showing.sourceEvidence,
        })),
        heldShowingIds,
        heldReason: heldShowingIds.length
          ? "source-evidence-review-required"
          : null,
        sourceNormalizedTitle,
        targetNormalizedTitle: mapping.title,
      }),
    );

    // Hold the entire mapping, including title alias changes, while any source
    // claim is unresolved. Otherwise the preview could silently relabel a film
    // whose showings were deliberately retained for review.
    if (apply && !heldShowingIds.length) {
      await client.showing.updateMany({
        where: {
          movieId: source.id,
          id: { in: showings.map((showing) => showing.id) },
        },
        data: { movieId: target.id },
      });
      await client.movie.update({
        where: { id: source.id },
        data: {
          name: sourceNormalizedTitle,
          normalizedTitle: sourceNormalizedTitle,
        },
      });
      await client.movie.update({
        where: { id: target.id },
        data: {
          name: target.tmdbMetadata.title,
          normalizedTitle: mapping.title,
        },
      });
    }
  }
}

export async function runAmbiguousTmdbRepairs(
  client: Pick<typeof db, "movie" | "showing" | "$transaction"> = db,
  apply = false,
) {
  if (apply) {
    await client.$transaction((tx) => repair(tx, true), {
      isolationLevel: "Serializable",
    });
  } else {
    await repair(client, false);
    console.info(
      "No writes performed. Run with --apply after reviewing the mappings.",
    );
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply")) {
    throw new Error("Usage: repair-ambiguous-tmdb-matches.ts [--apply]");
  }
  try {
    await runAmbiguousTmdbRepairs(db, args.includes("--apply"));
  } finally {
    await db.$disconnect();
  }
}
