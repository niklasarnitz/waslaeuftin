import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@waslaeuftin/components/ui/card";

export interface MatchingProvider {
  provider: string;
  total: number;
  unmatched: number;
  outsideCohorts: number;
  recentMatched: number;
  recentRejected: number;
  recentUnknown: number;
  previousMatched: number;
  previousRejected: number;
  previousUnknown: number;
  titles: {
    movieId: number;
    title: string;
    count: number;
    reasons: { reason: string; count: number }[];
  }[];
}

export interface MatchingDashboardProps {
  asOf: string;
  providers: MatchingProvider[];
}

const rate = (matched: number, rejected: number) =>
  matched + rejected > 0 ? (100 * rejected) / (matched + rejected) : null;

const cohortLabel = (matched: number, rejected: number, unknown: number) => {
  const value = rate(matched, rejected);
  return `${value === null ? "No known decisions" : `${value.toFixed(1)}% rejected (${rejected}/${matched + rejected})`} · ${unknown} unknown`;
};

export function MatchingDashboard({ asOf, providers }: MatchingDashboardProps) {
  return (
    <section className="space-y-3" aria-labelledby="matching-heading">
      <h2 id="matching-heading" className="text-lg font-semibold">
        Production matching
      </h2>
      <p className="text-muted-foreground text-sm">
        Next 28 days · Updated {asOf.slice(0, 16).replace("T", " ")} UTC ·
        Cached for 15 minutes. Each provider lists its 10 most frequent
        unmatched movie records.
      </p>
      <p className="text-muted-foreground text-xs">
        Rates use the latest decision per listed showing, grouped by evaluation
        date. Unknown decisions are excluded. This is a snapshot, not run
        history. A higher rejection rate can also reflect a different schedule.
      </p>
      {providers.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No matching data available.
        </p>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {providers.map((provider) => {
          const recent = rate(provider.recentMatched, provider.recentRejected);
          const previous = rate(
            provider.previousMatched,
            provider.previousRejected,
          );
          const delta =
            recent !== null && previous !== null ? recent - previous : null;
          return (
            <Card key={provider.provider}>
              <CardHeader className="pb-4">
                <CardTitle>{provider.provider}</CardTitle>
                <CardDescription>
                  {provider.total
                    ? `${provider.unmatched}/${provider.total} showings without TMDB`
                    : "No listed showings in this window."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <dl className="space-y-1 text-xs tabular-nums">
                  <div>
                    <dt className="text-muted-foreground">Last 7 days</dt>
                    <dd>
                      {cohortLabel(
                        provider.recentMatched,
                        provider.recentRejected,
                        provider.recentUnknown,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Preceding 7 days</dt>
                    <dd>
                      {cohortLabel(
                        provider.previousMatched,
                        provider.previousRejected,
                        provider.previousUnknown,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Rejection change</dt>
                    <dd
                      className={
                        delta !== null && delta > 0
                          ? "text-amber-700 dark:text-amber-400"
                          : ""
                      }
                    >
                      {delta === null
                        ? "Unavailable: both weeks need known decisions"
                        : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} percentage points`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      Evaluated outside these weeks or undated
                    </dt>
                    <dd>{provider.outsideCohorts} showings</dd>
                  </div>
                </dl>
                {provider.titles.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <caption className="sr-only">
                        Unmatched titles and stored reasons for{" "}
                        {provider.provider}
                      </caption>
                      <thead className="text-muted-foreground">
                        <tr>
                          <th scope="col" className="py-1 pr-2 font-medium">
                            Title
                          </th>
                          <th scope="col" className="py-1 pr-2 font-medium">
                            Showings
                          </th>
                          <th scope="col" className="py-1 font-medium">
                            Stored reasons
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {provider.titles.map((title) => (
                          <tr
                            key={title.movieId}
                            className="border-t border-slate-100 dark:border-slate-800"
                          >
                            <td className="max-w-48 py-2 pr-2 break-words">
                              {title.title}
                              <span className="text-muted-foreground block">
                                Movie #{title.movieId}
                              </span>
                            </td>
                            <td className="py-2 pr-2 tabular-nums">
                              {title.count}
                            </td>
                            <td className="py-2">
                              {title.reasons.map(({ reason, count }) => (
                                <div key={reason}>
                                  {reason}: {count}
                                </div>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : provider.total ? (
                  <p className="text-muted-foreground text-xs">
                    No unmatched titles in this window.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
