"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Compass, Loader2, MapPin, Ticket } from "lucide-react";

import type { ListingCinema } from "@waslaeuftin/core";
import { CommandSearch } from "@waslaeuftin/components/CommandSearch";
import { ProgrammeResults } from "@waslaeuftin/components/movie-listing/ProgrammeResults";
import { SavedAreaPicker } from "@waslaeuftin/components/SavedAreaPicker";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { Button } from "@waslaeuftin/components/ui/button";
import { UrlDatePicker } from "@waslaeuftin/components/UrlDatePicker";
import {
  createScheduleDate,
  formatDistance,
  formatShowingTime,
} from "@waslaeuftin/core";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useProgramme } from "@waslaeuftin/hooks/useProgramme";
import {
  clampRadius,
  DEFAULT_RADIUS_KM,
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  readSavedAreas,
  selectArea,
  setAreaRadius,
  useSavedAreas,
} from "@waslaeuftin/hooks/useSavedAreas";
import { api } from "@waslaeuftin/trpc/react";

type Coordinates = {
  latitude: number;
  longitude: number;
};

const RADIUS_COOKIE_NAME = "nearby-radius";
const RADIUS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year
// Firefox never calls either callback when the permission prompt is dismissed
// or the OS denies location access, and the API timeout only starts after
// permission is granted, so we need our own watchdog.
const LOCATION_WATCHDOG_MS = 15000;

const getInitialRadius = () => {
  if (typeof document === "undefined") return DEFAULT_RADIUS_KM;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${RADIUS_COOKIE_NAME}=([^;]*)`),
  );
  const stored = Number(match?.[1]);
  return match && Number.isFinite(stored)
    ? clampRadius(stored)
    : DEFAULT_RADIUS_KM;
};

export const NearbyCinemasSection = ({ date }: { date?: string | null }) => {
  const radiusId = useId();
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const { areas, activeArea } = useSavedAreas();
  const activeId = activeArea?.id ?? null;
  // A saved area has its own radius; this one belongs to the live location.
  const [liveRadiusKm, setLiveRadiusKm] = useState(getInitialRadius);
  // The slider position until it is applied, tied to the area it was moved for.
  const [radiusDraft, setRadiusDraft] = useState<{
    areaId: number | null;
    radiusKm: number;
  } | null>(null);
  const center = activeArea ?? coordinates;
  const appliedRadiusKm = activeArea?.radiusKm ?? liveRadiusKm;
  const radiusKm =
    radiusDraft?.areaId === activeId ? radiusDraft.radiusKm : appliedRadiusKm;
  const locationRequestId = useRef(0);
  const locationWatchdog = useRef<number | undefined>(undefined);

  const applyRadius = (areaId: number | null, radius: number) => {
    setRadiusDraft(null);
    if (areaId !== null) {
      setAreaRadius(areaId, radius);
      return;
    }
    setLiveRadiusKm(radius);
    document.cookie = `${RADIUS_COOKIE_NAME}=${radius}; path=/; max-age=${RADIUS_COOKIE_MAX_AGE}; SameSite=Lax`;
  };

  useEffect(() => {
    if (!radiusDraft) return;
    const timeout = window.setTimeout(
      () => applyRadius(radiusDraft.areaId, radiusDraft.radiusKm),
      250,
    );
    return () => window.clearTimeout(timeout);
  }, [radiusDraft]);

  const nearbyQuery = api.cinemas.getNearbyCinemas.useQuery(
    {
      latitude: center?.latitude ?? 0,
      longitude: center?.longitude ?? 0,
      maxDistanceKm: appliedRadiusKm,
      date: date ? createScheduleDate(0, new Date(date)) : undefined,
    },
    {
      enabled: Boolean(center),
      refetchOnWindowFocus: false,
    },
  );

  const nearbyCinemas = useMemo(
    () => nearbyQuery.data ?? [],
    [nearbyQuery.data],
  );

  const normalizedCinemas: (ListingCinema & {
    movies: NonNullable<typeof nearbyQuery.data>[number]["movies"];
  })[] = useMemo(() => {
    return nearbyCinemas.map((cinema) => ({
      id: cinema.id,
      slug: cinema.slug,
      name: cinema.name,
      city: { slug: cinema.city.slug, name: cinema.city.name },
      distanceKm: cinema.distanceKm,
      href: listingPath("cinema", cinema.slug, date, cinema.id),
      movies: cinema.movies,
    }));
  }, [nearbyCinemas, date]);

  const programme = useProgramme(normalizedCinemas);
  const { filteredCinemas, visibleCinemas, movies, showingsCount } = programme;

  // A location that arrives later must not replace an area chosen meanwhile.
  const cancelLocationRequest = () => {
    locationRequestId.current++;
    window.clearTimeout(locationWatchdog.current);
    setIsLocating(false);
    setLocationError(null);
  };

  const requestLocation = () => {
    if (!("geolocation" in navigator)) {
      setLocationError("Dein Browser unterstuetzt keine Standortfreigabe.");
      return;
    }

    const requestId = ++locationRequestId.current;
    setLocationError(null);
    setIsLocating(true);

    window.clearTimeout(locationWatchdog.current);
    locationWatchdog.current = window.setTimeout(() => {
      if (requestId !== locationRequestId.current) return;
      setLocationError(
        "Standort konnte nicht ermittelt werden. Bitte erlaube den Zugriff im Browser und versuche es erneut.",
      );
      setIsLocating(false);
    }, LOCATION_WATCHDOG_MS);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        // A late success (e.g. permission granted after the watchdog fired)
        // is still useful, so accept it as long as no newer request started.
        if (requestId !== locationRequestId.current) return;
        window.clearTimeout(locationWatchdog.current);
        setCoordinates({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        if (readSavedAreas().activeId !== null) selectArea(null);
        setLocationError(null);
        setIsLocating(false);
      },
      (error) => {
        if (requestId !== locationRequestId.current) return;
        window.clearTimeout(locationWatchdog.current);
        if (error.code === 1) {
          setLocationError(
            "Standortzugriff wurde blockiert. Bitte erlaube den Zugriff im Browser.",
          );
        } else {
          setLocationError(
            "Standort konnte nicht gelesen werden. Bitte versuche es erneut.",
          );
        }
        setIsLocating(false);
      },
      {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 5 * 60 * 1000,
      },
    );
  };

  // Locate on load only for visitors who already granted access and have no
  // active saved area. Everyone else sees the programme first and decides for
  // themselves.
  useEffect(() => {
    let cancelled = false;
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then(({ state }) => {
        if (
          !cancelled &&
          state === "granted" &&
          !locationRequestId.current &&
          readSavedAreas().activeId === null
        )
          requestLocation();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  const noNearbyCinemas =
    Boolean(center) && nearbyQuery.isSuccess && nearbyCinemas.length === 0;
  const showSearch = nearbyCinemas.length === 0 && !nearbyQuery.isLoading;

  return (
    <section className="sm:border-border/70 sm:via-background sm:rounded-[2rem] sm:border sm:bg-gradient-to-br sm:from-slate-50/90 sm:to-cyan-50/70 sm:p-5 sm:shadow-sm md:p-8 dark:sm:from-slate-950/60 dark:sm:to-slate-900/40">
      <h2 className="text-lg font-bold tracking-tight sm:text-xl">
        {showSearch
          ? noNearbyCinemas
            ? "Keine Kinos gefunden"
            : "Finde dein Kino"
          : activeArea
            ? `Filme für „${activeArea.name}“`
            : "Filme in deiner Nähe"}
      </h2>
      <p role="status" className="text-muted-foreground mt-1 mb-3 text-sm">
        {nearbyCinemas.length > 0 && (
          <>
            {movies.length} {movies.length === 1 ? "Film" : "Filme"}
            {" · "}
            {showingsCount}{" "}
            {showingsCount === 1 ? "Vorstellung" : "Vorstellungen"}
            {" · "}
            {filteredCinemas.length}{" "}
            {filteredCinemas.length === 1 ? "Kino" : "Kinos"}
            {" · "}
            {activeArea
              ? `${appliedRadiusKm} km um ${activeArea.cityName}`
              : `${appliedRadiusKm} km Umkreis`}
          </>
        )}
      </p>
      <SavedAreaPicker
        areas={areas}
        activeId={activeId}
        live={!activeArea && Boolean(coordinates)}
        isLocating={isLocating}
        onSelect={(id) => {
          cancelLocationRequest();
          selectArea(id);
        }}
        onUseLocation={requestLocation}
        onSaved={cancelLocationRequest}
      />
      {center ? (
        <ShowingFilterBar programme={programme}>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <label htmlFor={radiusId} className="font-medium">
              Umkreis: {radiusKm} km
            </label>
            <input
              id={radiusId}
              type="range"
              min={MIN_RADIUS_KM}
              max={MAX_RADIUS_KM}
              step={5}
              value={radiusKm}
              onChange={(event) =>
                setRadiusDraft({
                  areaId: activeId,
                  radiusKm: Number(event.target.value),
                })
              }
              className="accent-primary focus-visible:ring-ring h-8 w-36 focus-visible:ring-2 focus-visible:outline-none"
            />
            {!activeArea && (
              <button
                type="button"
                onClick={requestLocation}
                disabled={isLocating}
                className="hover:text-foreground focus-visible:ring-ring inline-flex min-h-8 items-center gap-1.5 rounded-md focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
              >
                <Compass aria-hidden="true" className="h-3.5 w-3.5" />
                Standort aktualisieren
              </button>
            )}
          </div>
        </ShowingFilterBar>
      ) : (
        <UrlDatePicker compact />
      )}

      {locationError && !showSearch && (
        <p className="border-border text-muted-foreground mt-4 rounded-xl border border-dashed px-3 py-2 text-sm">
          {locationError}
        </p>
      )}

      {nearbyQuery.isLoading && (
        <div className="text-muted-foreground mt-6 flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Nahe Kinos werden geladen...
        </div>
      )}

      {showSearch && (
        <div className="mt-3 space-y-3">
          <div>
            <p className="text-muted-foreground mt-1 max-w-xl text-sm">
              {noNearbyCinemas
                ? `Im Umkreis von ${appliedRadiusKm} km wurden keine Kinos mit Vorstellungen gefunden. Suche nach einer Stadt oder einem Kino.`
                : nearbyQuery.isError
                  ? "Die Kinos konnten nicht geladen werden. Suche stattdessen nach einer Stadt oder einem Kino."
                  : "Suche nach einer Stadt, einem Kino oder einem Film. Mit deinem Standort zeigen wir dir das Programm in deiner Nähe."}
            </p>
          </div>
          {noNearbyCinemas && appliedRadiusKm < MAX_RADIUS_KM && (
            <Button
              variant="outline"
              onClick={() =>
                applyRadius(activeId, clampRadius(appliedRadiusKm * 2))
              }
            >
              Umkreis auf {clampRadius(appliedRadiusKm * 2)} km vergrößern
            </Button>
          )}
          <CommandSearch inline />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              variant="outline"
              onClick={requestLocation}
              disabled={isLocating}
            >
              {isLocating ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <Compass aria-hidden="true" />
              )}
              {isLocating
                ? "Standort wird ermittelt…"
                : locationError || (coordinates && !activeArea)
                  ? "Standort erneut versuchen"
                  : "Kinos in meiner Nähe"}
            </Button>
            <Link
              href="/request-cinema"
              className="text-primary text-sm hover:underline"
            >
              Dein Kino fehlt? Kino wünschen
            </Link>
          </div>
          <p role="status" className="text-muted-foreground text-sm">
            {locationError}
          </p>
        </div>
      )}

      {/* If all cinemas are excluded, the filter bar says so and restores them. */}
      {visibleCinemas.length > 0 && (
        <>
          <div className="mt-4">
            <ProgrammeResults programme={programme} date={date} />
          </div>

          <div className="mt-6">
            <h3 className="text-foreground/60 text-sm font-semibold tracking-[0.14em] uppercase">
              Kinos in der Nähe
            </h3>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 sm:gap-3">
              {filteredCinemas.map((cinema) => {
                // ⚡ Bolt: Removed redundant nearbyCinemas.find() since cinema object already contains movies

                // ⚡ Bolt: Replace flatMap().sort()[0] with O(N) loop to avoid intermediate array allocations and O(N log N) sorting
                let nextShowing:
                  | (typeof cinema.movies)[number]["showings"][number]
                  | undefined = undefined;
                for (const movie of cinema.movies) {
                  for (const showing of movie.showings) {
                    if (
                      !nextShowing ||
                      showing.dateTime.getTime() <
                        nextShowing.dateTime.getTime()
                    ) {
                      nextShowing = showing;
                    }
                  }
                }

                return (
                  <article
                    key={cinema.id}
                    className="border-border/70 bg-background/80 hover:bg-background rounded-xl border p-3 transition-colors sm:rounded-2xl sm:p-4"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <Link
                          href={cinema.href!}
                          className="text-sm font-semibold tracking-tight hover:underline sm:text-base"
                        >
                          {cinema.name}
                        </Link>
                        {cinema.city && (
                          <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs sm:mt-1.5 sm:text-sm">
                            <MapPin className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                            <Link
                              href={listingPath("city", cinema.city.slug, date)}
                              className="hover:underline"
                            >
                              {cinema.city.name}
                            </Link>
                          </p>
                        )}
                      </div>
                      {cinema.distanceKm != null && (
                        <span className="bg-primary/10 text-primary shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold sm:px-2.5 sm:py-1 sm:text-xs">
                          {formatDistance(cinema.distanceKm)}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] sm:mt-3 sm:gap-2 sm:text-xs">
                      <span className="border-border/80 text-foreground/80 rounded-full border px-2 py-0.5 sm:px-2.5 sm:py-1">
                        {cinema.movies.length}{" "}
                        {cinema.movies.length === 1 ? "Film" : "Filme"}
                      </span>
                      <span className="border-border/80 text-foreground/80 rounded-full border px-2 py-0.5 sm:px-2.5 sm:py-1">
                        {(() => {
                          let count = 0;
                          for (const movie of cinema.movies) {
                            count += movie.showings.length;
                          }
                          return `${count} ${count === 1 ? "Vorstellung" : "Vorstellungen"}`;
                        })()}
                      </span>
                    </div>

                    {nextShowing && (
                      <p className="bg-muted/40 text-muted-foreground mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] sm:mt-3 sm:px-2.5 sm:py-1.5 sm:text-xs">
                        <Ticket className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                        Nächste Vorstellung um{" "}
                        {formatShowingTime(
                          nextShowing.dateTime,
                          nextShowing.timeZone,
                        )}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
};
