import type { AdminRun } from "./runData";

export const IdentityHoldDetails = ({ run }: { run: AdminRun }) => {
  if (run.identityHoldCount === 0) return null;
  return (
    <details className="pt-1 text-xs">
      <summary className="cursor-pointer text-amber-800 dark:text-amber-300">
        {run.identityHoldCount} screening identity holds · view diagnostics
      </summary>
      <div className="mt-2 space-y-2 rounded-md bg-slate-100 p-3 dark:bg-slate-900">
        <p className="text-muted-foreground">
          These screenings were not written because their movie identity needs
          review. Times below are UTC.
        </p>
        {run.identityHolds.length > 0 ? (
          <ul className="max-h-72 space-y-3 overflow-y-auto">
            {run.identityHolds.map((hold, index) => (
              <li key={index} className="space-y-1 break-words">
                <p className="font-medium">
                  Cinema #{hold.cinemaId} ·{" "}
                  {hold.dateTime
                    .replace("T", " ")
                    .replace(/(?:\.000)?Z$/, " UTC")}
                </p>
                <p>
                  Incoming movie #{hold.movieId} · Previous movie:{" "}
                  {hold.previousMovieId === null
                    ? "none"
                    : `#${hold.previousMovieId}`}
                </p>
                <p>{hold.reason || "Identity needs review."}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p>No readable per-screening diagnostics were recorded.</p>
        )}
        {run.identityHoldCount > run.identityHolds.length ? (
          <p className="text-muted-foreground">
            Showing {run.identityHolds.length} of {run.identityHoldCount} holds.
            Diagnostics are limited to the first 20 entries per run; unreadable
            entries are omitted.
          </p>
        ) : null}
      </div>
    </details>
  );
};
