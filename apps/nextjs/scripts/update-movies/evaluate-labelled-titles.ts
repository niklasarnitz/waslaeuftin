import { createHash } from "node:crypto";
import { z } from "zod";

import {
  MOVIE_MATCHER_VERSION,
  TmdbMovieMatcher,
} from "@waslaeuftin/helpers/tmdb/TmdbMovieMatcher";
import blind from "@waslaeuftin/tests/fixtures/blindMovieLabels.json";
import { decemberLabels } from "@waslaeuftin/tests/fixtures/decemberMovieLabels";
import original from "@waslaeuftin/tests/fixtures/heldOutMovieLabels.json";
import winter from "@waslaeuftin/tests/fixtures/winterMovieLabels.json";
import yorck from "@waslaeuftin/tests/fixtures/yorckMovieLabels.json";

// Labels must be independently verified before running this command. Evaluate
// raw titles only: target-derived metadata is not observed provider evidence.
const [labelsPath, outputPath, ...extra] = process.argv.slice(2);
if (!labelsPath || !outputPath || extra.length) {
  throw new Error(
    "Usage: evaluate-labelled-titles.ts <labels.json|--all> <report.json>",
  );
}
const input =
  labelsPath === "--all"
    ? JSON.stringify({
        cases: Object.entries({
          original,
          december: decemberLabels,
          winter,
          blind,
          yorck,
        }).flatMap(([stratum, set]) =>
          set.cases.map(({ title, expectedTmdbId }) => ({
            title,
            expectedTmdbId,
            stratum,
          })),
        ),
      })
    : await Bun.file(labelsPath).text();
const labels = z
  .object({
    cases: z
      .array(
        z.object({
          title: z.string(),
          expectedTmdbId: z.number().int().positive().nullable(),
          stratum: z.string().optional(),
        }),
      )
      .min(1),
  })
  .parse(JSON.parse(input));
const matcher = new TmdbMovieMatcher();
const results = [];
for (const label of labels.cases) {
  if (results.length && results.length % 50 === 0)
    console.info(`Evaluated ${results.length}/${labels.cases.length}`);
  const started = performance.now();
  try {
    const evaluation = await matcher.evaluate(label.title);
    const acceptedId = evaluation.acceptedCandidate?.tmdbMovieId ?? null;
    const retrieved =
      label.expectedTmdbId === null || !evaluation.retrievedIds
        ? null
        : evaluation.retrievedIds.includes(label.expectedTmdbId);
    results.push({
      ...label,
      retrieved,
      acceptedId,
      correct: acceptedId === label.expectedTmdbId,
      elapsedMs: performance.now() - started,
      evaluation,
    });
  } catch (error) {
    // Transport errors may include the full request URL, including api_key.
    const status =
      error instanceof Error
        ? error.message.match(/failed \((\d{3})\)/)?.[1]
        : undefined;
    if (status === "401" || status === "403")
      throw new Error(
        `TMDB authentication failed (${status}). Check TMDB_API_KEY.`,
      );
    results.push({
      ...label,
      retrieved: null,
      acceptedId: null,
      correct: false,
      elapsedMs: performance.now() - started,
      error: status ? `TMDB HTTP ${status}` : "Evaluation failed",
    });
  }
}
const accepted = results.filter((result) => result.acceptedId !== null);
const correctAccepted = accepted.filter((result) => result.correct).length;
const searched = results.filter((result) => result.retrieved !== null);
const retrieved = searched.filter((result) => result.retrieved);
const summary = {
  total: results.length,
  searchedPositives: searched.length,
  retrievalMisses: searched.length - retrieved.length,
  retrievalRecall: searched.length ? retrieved.length / searched.length : null,
  retrievedButNotMatched: retrieved.filter((result) => !result.correct).length,
  skippedPositives: results.filter(
    (result) =>
      !("error" in result) &&
      result.expectedTmdbId !== null &&
      result.retrieved === null,
  ).length,
  correctAbstentions: results.filter(
    (result) => result.correct && result.acceptedId === null,
  ).length,
  labelledPositive: labels.cases.filter(
    (label) => label.expectedTmdbId !== null,
  ).length,
  correctOutcomes: results.filter((result) => result.correct).length,
  accepted: accepted.length,
  correctAccepted,
  wrongAccepts: accepted.length - correctAccepted,
  abstentions: results.filter(
    (result) => !("error" in result) && result.acceptedId === null,
  ).length,
  errors: results.filter((result) => "error" in result).length,
  acceptedPrecision: accepted.length ? correctAccepted / accepted.length : null,
  acceptanceCoverage: accepted.length / results.length,
  elapsedMs: results.reduce((sum, result) => sum + result.elapsedMs, 0),
};
await Bun.write(
  outputPath,
  JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      matcherVersion: MOVIE_MATCHER_VERSION,
      labelsSha256: createHash("sha256").update(input).digest("hex"),
      inputMode: "raw titles, no target-derived evidence",
      summary,
      results,
    },
    null,
    2,
  ),
);
console.info(JSON.stringify(summary, null, 2));
if (summary.errors) process.exitCode = 1;
