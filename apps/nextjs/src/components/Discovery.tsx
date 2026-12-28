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
import { SCHEDULE_TIME_ZONE, scheduleDateKey } from "@waslaeuftin/core/date";
import {
  categories,
  discoveryPicks,
  filmGenres,
  recommendations,
} from "@waslaeuftin/helpers/discovery";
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
import { api } from "@waslaeuftin/trpc/react";

const dateLabel = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: SCHEDULE_TIME_ZONE,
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
  if (movie.movieId === null)
    return (
      <article className="bg-card flex items-start justify-between gap-3 rounded-2xl border p-4 shadow-sm">
        <div className="space-y-2">
          <h3 className="font-bold wrap-anywhere">{movie.name}</h3>
          <p className="text-muted-foreground text-sm">
            Noch nicht im Kinokatalog
          </p>
        </div>
        <WatchlistButton movie={movie} />
      </article>
    );
  const best = pick?.best;
  const href = movieWeekPath(
    movie.movieId,
    pick?.cities ?? [],
    best && scheduleDateKey(best.dateTime),
  );
  const title = movieLabel({ name: movie.name, tmdbMetadata: pick?.movie });
  return (
    <article className="bg-card flex min-w-0 gap-3 rounded-2xl border p-3 shadow-sm">
      <Link
        href={href}
        prefetch={false}
        aria-label={`${title} · Spielzeiten`}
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
            Nur in diesem Browser · keine TMDB-ID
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
                pick.movie.genres,
                pick.movie.runtime ? `${pick.movie.runtime} Min.` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="text-primary flex flex-wrap gap-1 text-[11px] font-semibold">
              {[
                best.debut
                  ? `Kinostart ${best.region} · ${best.debut.slice(8)}.${best.debut.slice(5, 7)}.`
                  : null,
                pick.recent ? "Neu vor Ort" : null,
                best.event ? "Event" : null,
                ...best.reasons,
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
              <strong>{dateLabel.format(best.dateTime)}</strong>
              {best.soldOut && (
                <span className="text-destructive"> · Ausverkauft</span>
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
          {pick ? "7 Tage vergleichen" : "Spielzeiten suchen"}{" "}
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
    ? recommendations(selection, movies, favorites, source === "include")
    : selection;
  const genres = personal
    ? [
        ...new Set([
          ...favorites,
          ...selection.flatMap((p) => filmGenres(p.movie.genres)),
        ]),
      ].sort((a, b) => a.localeCompare(b, "de"))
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
          <h2 className="text-xl font-bold">Welche Filme möchtest du sehen?</h2>
          <p className="text-muted-foreground text-sm">
            Tippe beim Film auf das Lesezeichen. Hier siehst du dann passende
            Termine in deinem Gebiet.
          </p>
          <Link
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
            href="/entdecken"
          >
            Filme entdecken <ArrowRight className="size-4" />
          </Link>
        </section>
      ) : (
        <>
          <section>
            <h2 className="mb-2 text-xl font-bold tracking-tight">
              {center
                ? `7 Tage rund um ${activeArea?.cityName ?? center.name}`
                : "Wo möchtest du ins Kino?"}
            </h2>
            <p className="text-muted-foreground mb-3 text-sm">
              {activeArea
                ? `${radius} km · Angeheftete Kinos, bevorzugte Sprachen und Formate zuerst.`
                : example
                  ? `Beispielgebiet · ${radius} km. Speichere ein Gebiet für deine eigenen Vorschläge.`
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
                {example.name} übernehmen
              </button>
            )}
          </section>
          {!watchlist && center && (
            <div
              className="flex flex-wrap gap-1 sm:gap-2"
              role="group"
              aria-label="Auswahl"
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
                  {item}
                </button>
              ))}
            </div>
          )}
          {enabled && query.isPending && (
            <p role="status">Spielzeiten werden geladen…</p>
          )}
          {enabled && query.isError && (
            <p role="alert">
              Spielzeiten konnten nicht geladen werden.{" "}
              <button
                className="text-primary underline"
                onClick={() => void query.refetch()}
              >
                Erneut versuchen
              </button>
            </p>
          )}
          {ready && (
            <section className="space-y-3">
              {personal && (
                <div className="bg-card space-y-2 rounded-2xl border p-3 text-sm sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold">Lieblingsgenres</h2>
                    {!!favorites.length && (
                      <button
                        className="text-primary min-h-8 text-xs font-semibold hover:underline"
                        onClick={() => choose([])}
                      >
                        Zurücksetzen
                      </button>
                    )}
                  </div>
                  {!!genres.length && (
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label="Lieblingsgenres"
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
                            {genre}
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
                    Genres aus der Merkliste einbeziehen
                  </label>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {genres.length
                      ? "Lieblingsgenres zuerst, danach "
                      : "Keine Genreangaben. Wir nutzen "}
                    {source === "include" &&
                      genres.length > 0 &&
                      "ähnliche Filme aus dem aktuellen Programm und "}
                    deine Kinovorlieben. Der Vergleich erfolgt in diesem
                    Browser.
                  </p>
                  {temporary && (
                    <p role="status">
                      Die Genre-Auswahl gilt nur für diesen Besuch.
                    </p>
                  )}
                </div>
              )}
              <h2 className="font-bold" aria-live="polite">
                {watchlist ? "Im Programm" : category} · {picks.length}
              </h2>
              {category === "Neu vor Ort" && (
                <p className="text-muted-foreground text-sm">
                  Seit letzter Woche neu gelistet, ohne frühere Vorstellung in
                  diesem Zeitraum. Auch Wiederaufführungen zählen.
                </p>
              )}
              {category === "Kinostarts" && (
                <p className="text-muted-foreground text-sm">
                  Kinostart im Land des Kinos in den letzten oder nächsten sechs
                  Tagen, einschließlich heute.
                </p>
              )}
              {!picks.length && (
                <p className="text-muted-foreground text-sm">
                  {personal
                    ? "Noch keine Vorschläge. Wir zeigen nur passende Filme, die du noch nicht gemerkt hast und die nicht als ausverkauft gemeldet sind."
                    : "Keine passenden Vorstellungen in dieser Auswahl."}
                  {exclusions.length > 0 &&
                    " Ausgeblendete Kinos werden nicht berücksichtigt."}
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
                  Mehr anzeigen
                </button>
              )}
            </section>
          )}
          {watchlist && missing.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-bold">
                {ready ? "Ohne gelisteten Termin im Gebiet" : "Gemerkte Filme"}{" "}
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
