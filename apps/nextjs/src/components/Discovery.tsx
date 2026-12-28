"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bookmark, Film } from "lucide-react";

import type { Category } from "@waslaeuftin/helpers/discovery";
import type { SavedMovie } from "@waslaeuftin/hooks/useWatchlist";
import { CinemaAccount } from "@waslaeuftin/components/CinemaAccount";
import { KinoAbos } from "@waslaeuftin/components/KinoAbos";
import { MovieCover } from "@waslaeuftin/components/MovieCover";
import { SavedAreaPicker } from "@waslaeuftin/components/SavedAreaPicker";
import { TrackerrControls } from "@waslaeuftin/components/Trackerr";
import { WatchlistButton } from "@waslaeuftin/components/WatchlistButton";
import { scheduleDateKey } from "@waslaeuftin/core/date";
import {
  categories,
  discoveryPicks,
  discoveryTimeZone,
  filmGenres,
  recommendations,
} from "@waslaeuftin/helpers/discovery";
import {
  discoveryGenres,
  discoveryLabel,
} from "@waslaeuftin/helpers/discoveryLanguage";
import { movieLabel, movieWeekPath } from "@waslaeuftin/helpers/seo";
import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";
import { useRecommendationPreferences } from "@waslaeuftin/hooks/useRecommendationPreferences";
import {
  addArea,
  DEFAULT_RADIUS_KM,
  selectArea,
  useSavedAreas,
} from "@waslaeuftin/hooks/useSavedAreas";
import { savedKey, useWatchlist } from "@waslaeuftin/hooks/useWatchlist";
import { useEnglish } from "@waslaeuftin/lib/language";
import { api } from "@waslaeuftin/trpc/react";

const dateLabel = (english: boolean, region: string) =>
  new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: discoveryTimeZone(region),
  });
type Pick = ReturnType<typeof discoveryPicks>[number];
const tones = [
  "from-indigo-950 via-indigo-800 to-sky-500",
  "from-rose-950 via-red-800 to-orange-400",
  "from-teal-950 via-teal-800 to-cyan-500",
  "from-violet-950 via-purple-800 to-pink-400",
];

function FilmTile({
  movie,
  pick,
  localOnly,
}: {
  movie: SavedMovie;
  pick?: Pick & { reason?: string };
  localOnly?: boolean;
}) {
  const english = useEnglish();
  if (movie.movieId === null)
    return (
      <article className="bg-card flex items-start justify-between gap-3 rounded-2xl border p-4 shadow-sm">
        <div className="space-y-2">
          <h3 className="font-bold wrap-anywhere">{movie.name}</h3>
          <p className="text-muted-foreground text-sm">
            {english
              ? "Not in the cinema catalogue yet"
              : "Noch nicht im Kinokatalog"}
          </p>
        </div>
        <WatchlistButton movie={movie} />
      </article>
    );
  const best = pick?.best;
  const href = movieWeekPath(
    movie.movieId,
    pick?.cities ?? [],
    best && scheduleDateKey(best.dateTime, discoveryTimeZone(best.region)),
  );
  const title = movieLabel({
    name: best && "title" in best ? best.title : movie.name,
    tmdbMetadata: pick?.movie,
  });
  return (
    <article className="bg-card flex min-w-0 gap-3 rounded-2xl border p-3 shadow-sm">
      <Link
        href={href}
        prefetch={false}
        aria-label={`${title} · ${english ? "Showtimes" : "Spielzeiten"}`}
        className="w-[28%] max-w-32 shrink-0 self-start"
      >
        {movie.coverUrl ? (
          <MovieCover title={title} coverUrl={movie.coverUrl} />
        ) : (
          <div
            aria-hidden
            className={`grid aspect-[2/3] place-items-center overflow-hidden rounded-xl bg-linear-to-tr text-white ${tones[movie.movieId % tones.length]}`}
          >
            <Film className="size-9 -rotate-12 opacity-70" strokeWidth={1.5} />
          </div>
        )}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-1">
          <h3 className="pt-1 text-sm leading-tight font-bold wrap-anywhere sm:text-base">
            <Link
              prefetch={false}
              href={href}
              className="block hover:underline"
            >
              {title}
            </Link>
          </h3>
          <WatchlistButton movie={{ ...movie, name: title }} />
        </div>
        {localOnly && (
          <p className="text-muted-foreground text-xs">
            {english
              ? "Only in this browser · no TMDB ID"
              : "Nur in diesem Browser · keine TMDB-ID"}
          </p>
        )}
        {pick && best && (
          <>
            {pick.reason && (
              <p className="text-primary text-xs font-semibold wrap-anywhere">
                {pick.reason}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {[
                discoveryGenres(pick.movie.genres, english),
                pick.movie.runtime
                  ? `${pick.movie.runtime} ${english ? "min" : "Min."}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="text-primary flex flex-wrap gap-1 text-[11px] font-semibold">
              {[
                best.debut
                  ? english
                    ? `Release ${best.region} · ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${best.debut}T12:00:00Z`))}`
                    : `Kinostart ${best.region} · ${best.debut.slice(8)}.${best.debut.slice(5, 7)}.`
                  : null,
                pick.recent ? discoveryLabel("Neu vor Ort", english) : null,
                best.event ? "Event" : null,
                ...best.reasons.map((reason) =>
                  discoveryLabel(reason ?? "", english),
                ),
              ].map(
                (label) =>
                  label && (
                    <span
                      key={label}
                      className="bg-primary/10 rounded-md px-1.5 py-0.5"
                    >
                      {label}
                    </span>
                  ),
              )}
            </div>
            <p className="text-xs leading-relaxed">
              <strong>
                {dateLabel(english, best.region).format(best.dateTime)}
              </strong>
              {best.soldOut && (
                <span className="text-destructive">
                  {" "}
                  · {english ? "Sold out" : "Ausverkauft"}
                </span>
              )}
              <br />
              {best.cinemaName} · {best.city}
            </p>
          </>
        )}
        <Link
          prefetch={false}
          className="text-primary mt-auto inline-flex min-h-8 items-center gap-1 text-xs font-semibold hover:underline"
          href={href}
        >
          {pick
            ? english
              ? "Compare 7 days"
              : "7 Tage vergleichen"
            : english
              ? "Find showtimes"
              : "Spielzeiten suchen"}{" "}
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
    </article>
  );
}

const grid = "grid gap-3 md:grid-cols-2 xl:grid-cols-3";
export function Discovery({
  watchlist = false,
  trackerr = false,
  accounts = false,
  example,
}: {
  watchlist?: boolean;
  trackerr?: boolean;
  accounts?: boolean;
  example?: { name: string; latitude: number | null; longitude: number | null };
}) {
  const english = useEnglish();
  const { movies } = useWatchlist();
  const { areas, activeArea } = useSavedAreas();
  const { preferences, exclusions } = useCinemaPreferences();
  const [category, setCategory] = useState<Category>("Alle");
  const [limit, setLimit] = useState(18);
  const personal = category === "Für dich";
  const { source, setSource, favorites, saveGenres, temporary } =
    useRecommendationPreferences();
  const choose = (next: string[]) => {
    saveGenres(next);
    setLimit(18);
  };
  const center = activeArea ?? example;
  const radius = activeArea?.radiusKm ?? DEFAULT_RADIUS_KM;
  const enabled = !!center && (!watchlist || !!movies.length);
  const query = api.cinemas.getDiscovery.useQuery(
    {
      latitude: center?.latitude ?? 0,
      longitude: center?.longitude ?? 0,
      maxDistanceKm: radius,
    },
    { enabled, refetchInterval: 60000 },
  );
  const selection = useMemo(() => {
    const saved = new Set(movies.map((m) => m.movieId));
    const savedTmdb = new Set(movies.map((m) => m.tmdbId));
    const films = query.data ?? [];
    return discoveryPicks(
      watchlist
        ? films.filter(
            (m) =>
              saved.has(m.movieId) || (m.tmdbId && savedTmdb.has(m.tmdbId)),
          )
        : films,
      preferences,
      new Set(exclusions.map((c) => c.id)),
      category,
    );
  }, [movies, watchlist, query.data, preferences, exclusions, category]);
  const picks = personal
    ? recommendations(
        selection,
        movies,
        favorites,
        source === "include",
        english,
      )
    : selection;
  const genres = personal
    ? [
        ...new Set([
          ...favorites,
          ...selection.flatMap((p) => filmGenres(p.movie.genres)),
        ]),
      ].sort((a, b) =>
        discoveryLabel(a, english).localeCompare(
          discoveryLabel(b, english),
          english ? "en" : "de",
        ),
      )
    : [];
  const ready = enabled && query.isSuccess;
  const matched = new Set(ready ? picks.map((p) => p.movie.movieId) : []);
  const matchedTmdb = new Set(ready ? picks.map((p) => p.movie.tmdbId) : []);
  const missing = movies
    .filter(
      (m) =>
        !(m.movieId && matched.has(m.movieId)) &&
        !(m.tmdbId && matchedTmdb.has(m.tmdbId)),
    )
    .reverse();
  const empty = watchlist && !movies.length;
  return (
    <main className="mx-auto max-w-[1200px] space-y-5 px-3 py-5 sm:p-6">
      {watchlist && accounts && <CinemaAccount />}
      {watchlist && (trackerr || !accounts) && (
        <TrackerrControls enabled={trackerr} />
      )}
      {watchlist && <KinoAbos />}
      {empty ? (
        <section className="bg-muted/40 space-y-3 rounded-2xl border px-5 py-12 text-center">
          <Bookmark aria-hidden className="text-primary mx-auto size-8" />
          <h2 className="text-xl font-bold">
            {english
              ? "Which films would you like to see?"
              : "Welche Filme möchtest du sehen?"}
          </h2>
          <p className="text-muted-foreground text-sm">
            {english
              ? "Tap the bookmark on a film. Matching screenings in your area will appear here."
              : "Tippe beim Film auf das Lesezeichen. Hier siehst du dann passende Termine in deinem Gebiet."}
          </p>
          <Link
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
            href="/entdecken"
          >
            {english ? "Discover films" : "Filme entdecken"}{" "}
            <ArrowRight className="size-4" />
          </Link>
        </section>
      ) : (
        <>
          <section>
            <h2 className="mb-2 text-xl font-bold tracking-tight">
              {center
                ? `${english ? "7 days around" : "7 Tage rund um"} ${activeArea?.cityName ?? center.name}`
                : english
                  ? "Where would you like to go to the cinema?"
                  : "Wo möchtest du ins Kino?"}
            </h2>
            <p className="text-muted-foreground mb-3 text-sm">
              {activeArea
                ? `${radius} km · ${english ? "Pinned cinemas, preferred languages and formats first." : "Angeheftete Kinos, bevorzugte Sprachen und Formate zuerst."}`
                : example
                  ? english
                    ? `Example area · ${radius} km. Save an area for your own suggestions.`
                    : `Beispielgebiet · ${radius} km. Speichere ein Gebiet für deine eigenen Vorschläge.`
                  : english
                    ? "Save an area to see local showtimes."
                    : "Speichere ein Gebiet, um lokale Spielzeiten zu sehen."}
            </p>
            <SavedAreaPicker
              areas={areas}
              activeId={activeArea?.id ?? null}
              onSelect={selectArea}
            />
            {!activeArea && !areas.length && example && (
              <button
                className="text-primary text-sm font-semibold hover:underline"
                onClick={() => {
                  if (example.latitude != null && example.longitude != null)
                    addArea({
                      name: example.name,
                      cityName: example.name,
                      latitude: example.latitude,
                      longitude: example.longitude,
                      radiusKm: radius,
                    });
                }}
              >
                {english ? `Use ${example.name}` : `${example.name} übernehmen`}
              </button>
            )}
          </section>
          {!watchlist && center && (
            <div
              className="flex flex-wrap gap-1 sm:gap-2"
              role="group"
              aria-label={english ? "Selection" : "Auswahl"}
            >
              {categories.map((item) => (
                <button
                  key={item}
                  aria-pressed={category === item}
                  onClick={() => {
                    setCategory(item);
                    setLimit(18);
                  }}
                  className={`min-h-9 rounded-full border px-2 text-xs font-semibold sm:px-3 ${category === item ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"}`}
                >
                  {discoveryLabel(item, english)}
                </button>
              ))}
            </div>
          )}
          {enabled && query.isPending && (
            <p role="status">
              {english ? "Loading showtimes…" : "Spielzeiten werden geladen…"}
            </p>
          )}
          {enabled && query.isError && (
            <p role="alert">
              {english
                ? "Showtimes could not be loaded."
                : "Spielzeiten konnten nicht geladen werden."}{" "}
              <button
                className="text-primary underline"
                onClick={() => void query.refetch()}
              >
                {english ? "Try again" : "Erneut versuchen"}
              </button>
            </p>
          )}
          {ready && (
            <section className="space-y-3">
              {personal && (
                <div className="bg-card space-y-2 rounded-2xl border p-3 text-sm sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold">
                      {english ? "Favourite genres" : "Lieblingsgenres"}
                    </h2>
                    {!!favorites.length && (
                      <button
                        className="text-primary min-h-8 text-xs font-semibold hover:underline"
                        onClick={() => choose([])}
                      >
                        {english ? "Reset" : "Zurücksetzen"}
                      </button>
                    )}
                  </div>
                  {!!genres.length && (
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label={
                        english ? "Favourite genres" : "Lieblingsgenres"
                      }
                    >
                      {genres.map((genre) => {
                        const active = favorites.includes(genre);
                        return (
                          <button
                            key={genre}
                            aria-pressed={active}
                            className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                            onClick={() =>
                              choose(
                                active
                                  ? favorites.filter((g) => g !== genre)
                                  : [...favorites, genre],
                              )
                            }
                          >
                            {discoveryLabel(genre, english)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <label className="flex min-h-8 items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={source === "include"}
                      onChange={(e) =>
                        setSource(e.target.checked ? "include" : "ignore")
                      }
                    />
                    {english
                      ? "Include genres from your watchlist"
                      : "Genres aus der Merkliste einbeziehen"}
                  </label>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {genres.length
                      ? english
                        ? "Favourite genres first, then "
                        : "Lieblingsgenres zuerst, danach "
                      : english
                        ? "No genre information. We use "
                        : "Keine Genreangaben. Wir nutzen "}
                    {source === "include" &&
                      genres.length > 0 &&
                      (english
                        ? "similar films from the current programme and "
                        : "ähnliche Filme aus dem aktuellen Programm und ")}
                    {english
                      ? "your cinema preferences. Comparisons are made in this browser."
                      : "deine Kinovorlieben. Der Vergleich erfolgt in diesem Browser."}
                  </p>
                  {temporary && (
                    <p role="status">
                      {english
                        ? "Your genre selection only applies to this visit."
                        : "Die Genre-Auswahl gilt nur für diesen Besuch."}
                    </p>
                  )}
                </div>
              )}
              <h2 className="font-bold" aria-live="polite">
                {watchlist
                  ? english
                    ? "Now showing"
                    : "Im Programm"
                  : discoveryLabel(category, english)}{" "}
                · {picks.length}
              </h2>
              {category === "Neu vor Ort" && (
                <p className="text-muted-foreground text-sm">
                  {english
                    ? "Newly listed since last week, with no earlier screening in this period. Re-releases count too."
                    : "Seit letzter Woche neu gelistet, ohne frühere Vorstellung in diesem Zeitraum. Auch Wiederaufführungen zählen."}
                </p>
              )}
              {category === "Kinostarts" && (
                <p className="text-muted-foreground text-sm">
                  {english
                    ? "Released in the cinema’s country within the past or next six days, including today."
                    : "Kinostart im Land des Kinos in den letzten oder nächsten sechs Tagen, einschließlich heute."}
                </p>
              )}
              {!picks.length && (
                <p className="text-muted-foreground text-sm">
                  {personal
                    ? english
                      ? "No suggestions yet. We only show matching films you have not saved and that are not reported as sold out."
                      : "Noch keine Vorschläge. Wir zeigen nur passende Filme, die du noch nicht gemerkt hast und die nicht als ausverkauft gemeldet sind."
                    : english
                      ? "No matching screenings in this selection."
                      : "Keine passenden Vorstellungen in dieser Auswahl."}
                  {exclusions.length > 0 &&
                    (english
                      ? " Hidden cinemas are not included."
                      : " Ausgeblendete Kinos werden nicht berücksichtigt.")}
                </p>
              )}
              <div className={grid}>
                {picks.slice(0, watchlist ? undefined : limit).map((pick) => (
                  <FilmTile
                    key={pick.movie.movieId}
                    movie={pick.movie}
                    localOnly={trackerr && !pick.movie.tmdbId}
                    pick={pick}
                  />
                ))}
              </div>
              {!watchlist && picks.length > limit && (
                <button
                  className="text-primary rounded-xl border px-4 py-2 text-sm font-semibold"
                  onClick={() => setLimit(limit + 18)}
                >
                  {english ? "Show more" : "Mehr anzeigen"}
                </button>
              )}
            </section>
          )}
          {watchlist && missing.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-bold">
                {ready
                  ? english
                    ? "No listed screening in this area"
                    : "Ohne gelisteten Termin im Gebiet"
                  : english
                    ? "Saved films"
                    : "Gemerkte Filme"}{" "}
                · {missing.length}
              </h2>
              <div className={grid}>
                {missing.map((movie) => (
                  <FilmTile
                    movie={movie}
                    key={savedKey(movie)}
                    localOnly={trackerr && !movie.tmdbId}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
