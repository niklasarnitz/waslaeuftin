import React, { useEffect } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";

import type { ListingMovieCard as GroupedMovie } from "@waslaeuftin/core";
import { displayMetadata, groupMoviesByTitle } from "@waslaeuftin/core";
import { AppIcon } from "@waslaeuftin/expo/components/app-icon";
import { CinemaShowingsCard } from "@waslaeuftin/expo/components/cinema-showings-card";
import { MoviePoster } from "@waslaeuftin/expo/components/movie-poster";
import { useTrackMobileScreen } from "@waslaeuftin/expo/utils/analytics";
import { trpc } from "@waslaeuftin/expo/utils/api";
import { openExternalUrl } from "@waslaeuftin/expo/utils/open-url";
import { useRefresh } from "@waslaeuftin/expo/utils/refresh";
import { useReminderCinemas } from "@waslaeuftin/expo/utils/reminder-cinemas";
import {
  parseProgrammeDate as parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/expo/utils/schedule";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";

function getFirstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function parseMovieParam(movieParam: string | string[] | undefined) {
  const rawMovie = getFirstParam(movieParam);
  if (!rawMovie) return null;

  try {
    const movie = JSON.parse(rawMovie) as GroupedMovie | null;
    return movie &&
      typeof movie.name === "string" &&
      Array.isArray(movie.cinemas) &&
      movie.cinemas.every(
        (entry) =>
          Number.isSafeInteger(entry.cinema.id) &&
          Array.isArray(entry.showings),
      )
      ? movie
      : null;
  } catch {
    return null;
  }
}

export default function MovieDetailScreen() {
  const english = useEnglish();
  const navigation = useNavigation();
  const router = useRouter();
  const primaryColor = usePrimaryColor();
  const { refreshing, onRefresh } = useRefresh();
  useTrackMobileScreen("movie");
  const params = useLocalSearchParams<{
    movie?: string | string[];
    movieName?: string | string[];
    tmdbMovieId?: string | string[];
    movieId?: string | string[];
    cinemaId?: string | string[];
    cinemaSlug?: string | string[];
    cinemaIds?: string | string[];
    date?: string | string[];
  }>();
  const paramMovie = React.useMemo(
    () => parseMovieParam(params.movie),
    [params.movie],
  );
  const fallbackTitle = getFirstParam(params.movieName) ?? "Film";
  const tmdbMovieId = Number(
    getFirstParam(params.tmdbMovieId) ?? paramMovie?.tmdbMetadata?.tmdbId,
  );
  const hasTmdbId = Number.isSafeInteger(tmdbMovieId) && tmdbMovieId > 0;
  const movieId = Number(getFirstParam(params.movieId) ?? paramMovie?.movieId);
  const hasMovieId = Number.isSafeInteger(movieId) && movieId > 0;
  const cinemaId = Number(getFirstParam(params.cinemaId));
  const cinemaSlug = getFirstParam(params.cinemaSlug);
  const hasTarget =
    (Number.isSafeInteger(cinemaId) && cinemaId > 0) || !!cinemaSlug;
  const snapshotShowingDate = paramMovie?.cinemas[0]?.showings[0]?.dateTime;
  const date =
    parseScheduleDate(getFirstParam(params.date)) ??
    (snapshotShowingDate &&
    Number.isFinite(new Date(snapshotShowingDate).getTime())
      ? parseScheduleDate(
          scheduleDateKey(
            snapshotShowingDate,
            paramMovie.cinemas[0]?.showings[0]?.timeZone,
          ),
        )
      : undefined);
  const profile = useReminderCinemas();
  const cinemaIdsParam = getFirstParam(params.cinemaIds);
  const usesProfile = !cinemaIdsParam && !paramMovie;
  const contextIds = cinemaIdsParam
    ? cinemaIdsParam
        .split(",")
        .map(Number)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, 500)
    : (paramMovie?.cinemas.map(({ cinema }) => cinema.id) ?? [
        ...new Set([...profile.cinemaIds, ...profile.favoriteCinemaIds]),
      ]);
  const hasContext = contextIds.length > 0;
  const targetQuery = useQuery(
    trpc.cinemas.getCinemaBySlug.queryOptions(
      {
        cinemaSlug: cinemaSlug ?? "",
        cinemaId:
          Number.isSafeInteger(cinemaId) && cinemaId > 0 ? cinemaId : undefined,
        date,
      },
      { enabled: hasTarget, staleTime: 0, refetchOnMount: "always" },
    ),
  );
  const contextQuery = useQuery(
    trpc.cinemas.getFavoriteMovies.queryOptions(
      {
        cinemaIds: contextIds,
        date,
        keepDayMetadata: !!date,
        tmdbMovieId: !date && hasTmdbId ? tmdbMovieId : undefined,
      },
      {
        enabled:
          !hasTarget &&
          hasContext &&
          (!usesProfile || (!profile.isLoading && !profile.isError)),
        staleTime: 0,
        refetchOnMount: "always",
      },
    ),
  );

  const currentQuery = hasTarget ? targetQuery : contextQuery;
  const programmeLoading =
    currentQuery.isLoading || (!hasTarget && usesProfile && profile.isLoading);
  const programmeError =
    currentQuery.isError || (!hasTarget && usesProfile && profile.isError);
  const retryProgramme = () => {
    if (!hasTarget && usesProfile) profile.retry();
    if (hasTarget || hasContext) void currentQuery.refetch();
  };
  const hasVerifiedProgramme =
    currentQuery.isFetchedAfterMount &&
    !currentQuery.isFetching &&
    !programmeError;
  const matchesMovie = (candidate: GroupedMovie) =>
    hasMovieId
      ? candidate.movieId === movieId
      : hasTmdbId
        ? candidate.tmdbMetadata?.tmdbId === tmdbMovieId
        : !!paramMovie &&
          candidate.cinemas.some(({ showings }) =>
            showings.some((showing) =>
              paramMovie.cinemas.some((entry) =>
                entry.showings.some(
                  (oldShowing) => oldShowing.id === showing.id,
                ),
              ),
            ),
          );
  const freshMovie: GroupedMovie | null | undefined = hasTarget
    ? targetQuery.data
      ? groupMoviesByTitle([targetQuery.data], {
          filterPastShowings: false,
        }).find(matchesMovie)
      : null
    : contextQuery.data?.find(matchesMovie);
  const movieTimeZone =
    freshMovie?.cinemas[0]?.showings[0]?.timeZone ??
    paramMovie?.cinemas[0]?.showings[0]?.timeZone;
  const futureCinemas = (freshMovie?.cinemas ?? [])
    .map((entry) => ({
      ...entry,
      showings: entry.showings.filter(
        (showing) => new Date(showing.dateTime).getTime() > Date.now(),
      ),
    }))
    .filter((entry) => entry.showings.length > 0);
  // Installed links may contain a snapshot. It is metadata-only while reloading,
  // never a permanent source of booking links (including after pull-to-refresh).
  const movie: GroupedMovie | null = programmeError
    ? null
    : freshMovie
      ? {
          ...freshMovie,
          cinemas: futureCinemas,
          showingsCount: futureCinemas.reduce(
            (count, entry) => count + entry.showings.length,
            0,
          ),
        }
      : (programmeLoading || !!date) && paramMovie
        ? { ...paramMovie, cinemas: [], showingsCount: 0 }
        : null;

  useEffect(() => {
    navigation.setOptions({
      title: movie?.name ?? fallbackTitle,
      headerLargeTitle: false,
    });
  }, [fallbackTitle, movie?.name, navigation]);

  if (!movie) {
    if (programmeLoading) {
      return (
        <View className="bg-background flex-1 items-center justify-center p-6">
          <ActivityIndicator color={primaryColor} size="small" />
          <Text className="text-muted-foreground mt-2 text-xs font-medium">
            {english
              ? "Finding nearby cinemas…"
              : "Suche Kinos in deiner Nähe…"}
          </Text>
        </View>
      );
    }

    return (
      <View className="bg-background flex-1 items-center justify-center p-6">
        <Text className="text-foreground text-base font-semibold">
          {programmeError
            ? english
              ? "Could not load the programme"
              : "Spielplan konnte nicht geladen werden"
            : hasTarget
              ? english
                ? "The announced showing is no longer available"
                : "Die angekündigte Vorstellung ist nicht mehr verfügbar"
              : hasTmdbId || hasMovieId
                ? english
                  ? "No showings near you at the moment"
                  : "Aktuell keine Vorstellungen in deiner Nähe"
                : english
                  ? "Could not open film"
                  : "Film konnte nicht geöffnet werden"}
        </Text>
        <Text className="text-muted-foreground mt-1 text-center text-xs">
          {programmeError
            ? english
              ? "Could not check current availability. Please try again."
              : "Die aktuelle Verfügbarkeit konnte nicht geprüft werden. Bitte erneut versuchen."
            : !hasTarget && !hasContext
              ? english
                ? "Enable location on the home screen or save favourite cinemas to find showings."
                : "Erlaube den Standort auf der Startseite oder speichere Lieblingskinos, um Vorstellungen zu finden."
              : hasTarget
                ? english
                  ? "The programme has been checked again. Search other cinemas or choose another date on the cinema page."
                  : "Der Spielplan wurde neu geprüft. Suche nach anderen Kinos oder wähle auf der Kinoseite ein anderes Datum."
                : hasTmdbId || hasMovieId
                  ? english
                    ? "This film is not currently showing at any cinema near you."
                    : "Dieser Film läuft derzeit in keinem Kino in deiner Nähe."
                  : english
                    ? "Please reopen the film from the film list."
                    : "Öffne den Film bitte erneut aus der Filmliste."}
        </Text>
        {programmeError && (
          <Pressable
            accessibilityRole="button"
            onPress={retryProgramme}
            className="p-4"
          >
            <Text className="text-primary">
              {english ? "Try again" : "Erneut versuchen"}
            </Text>
          </Pressable>
        )}
        {hasTarget && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/cinema/[cinemaSlug]",
                params: {
                  cinemaSlug: cinemaSlug ?? "kino",
                  cinemaId:
                    Number.isSafeInteger(cinemaId) && cinemaId > 0
                      ? String(cinemaId)
                      : undefined,
                  date: date ? scheduleDateKey(date) : undefined,
                },
              })
            }
            className="p-4"
          >
            <Text className="text-primary">
              {english ? "Open cinema programme" : "Spielplan des Kinos öffnen"}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.navigate("/(search)")}
          className="p-4"
        >
          <Text className="text-primary">
            {english ? "Search other cinemas" : "Andere Kinos suchen"}
          </Text>
        </Pressable>
      </View>
    );
  }

  const meta = displayMetadata(movie);
  const activeTmdbId = meta?.tmdbId ?? (hasTmdbId ? tmdbMovieId : null);
  const tmdbMovieUrl = activeTmdbId
    ? `https://www.themoviedb.org/movie/${activeTmdbId}`
    : null;

  const openWebUrl = (url: string) => {
    void openExternalUrl(url);
  };

  const directors = meta?.directors ?? [];
  const cast = meta?.cast ?? [];
  const productionCompanies = meta?.productionCompanies ?? [];
  const keywords = Array.isArray(meta?.keywordsJson)
    ? meta.keywordsJson.filter(
        (keyword: unknown): keyword is { id: number; name: string } =>
          typeof keyword === "object" &&
          keyword !== null &&
          "id" in keyword &&
          typeof keyword.id === "number" &&
          "name" in keyword &&
          typeof keyword.name === "string",
      )
    : [];

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="bg-background flex-1"
      contentContainerStyle={{ padding: 16, gap: 16 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={primaryColor}
        />
      }
    >
      {currentQuery.isFetching && (
        <Text className="text-muted-foreground">
          {english
            ? "Checking the programme again…"
            : "Spielplan wird neu geprüft…"}
        </Text>
      )}
      <View
        className="bg-card gap-4 rounded-3xl p-4"
        style={{ borderCurve: "continuous" }}
      >
        <View className="flex-row gap-4">
          <MoviePoster coverUrl={movie.coverUrl} size="lg" />
          <View className="min-w-0 flex-1 gap-2">
            <Text className="text-foreground text-2xl leading-tight font-bold tracking-tight">
              {movie.name}
            </Text>
            {meta?.tagline ? (
              <Text className="text-muted-foreground text-xs italic">
                "{meta.tagline}"
              </Text>
            ) : null}

            {/* Badges */}
            <View className="flex-row flex-wrap gap-1.5">
              {meta?.certification && (
                <View className="bg-muted border-border rounded-full border px-2 py-0.5">
                  <Text className="text-muted-foreground text-[10px] font-bold uppercase">
                    {movie.tmdbMetadata &&
                    movieTimeZone !== "Europe/London" &&
                    movieTimeZone !== "Europe/Dublin"
                      ? `FSK ${meta.certification}`
                      : meta.certification}
                  </Text>
                </View>
              )}
              {meta?.runtime ? (
                <View className="bg-muted border-border rounded-full border px-2 py-0.5">
                  <Text className="text-muted-foreground text-[10px] font-semibold">
                    {meta.runtime} {english ? "min" : "Min."}
                  </Text>
                </View>
              ) : null}
              {meta?.voteAverage ? (
                <View className="flex-row items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5">
                  <AppIcon name="star.fill" color="#F59E0B" size={10} />
                  <Text className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                    {meta.voteAverage.toLocaleString(
                      english ? "en-GB" : "de-DE",
                      { minimumFractionDigits: 1, maximumFractionDigits: 1 },
                    )}
                  </Text>
                </View>
              ) : null}
              <View className="bg-primary/10 rounded-full px-2 py-0.5">
                <Text className="text-primary text-[10px] font-semibold">
                  {movie.showingsCount}{" "}
                  {english
                    ? movie.showingsCount === 1
                      ? "showing"
                      : "showings"
                    : movie.showingsCount === 1
                      ? "Vorstellung"
                      : "Vorstellungen"}
                </Text>
              </View>
              <View className="bg-primary/10 rounded-full px-2 py-0.5">
                <Text className="text-primary text-[10px] font-semibold">
                  {movie.cinemas.length}{" "}
                  {english
                    ? movie.cinemas.length === 1
                      ? "cinema"
                      : "cinemas"
                    : movie.cinemas.length === 1
                      ? "Kino"
                      : "Kinos"}
                </Text>
              </View>
            </View>

            {/* Action Buttons Row: Watch Trailer & Open MovieDB */}
            <View className="mt-2 flex-row flex-wrap gap-2">
              {meta?.trailerUrl && (
                <Pressable
                  onPress={() => meta.trailerUrl && openWebUrl(meta.trailerUrl)}
                  accessibilityRole="button"
                  className="bg-action flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-80"
                  style={{ borderCurve: "continuous", minHeight: 44 }}
                >
                  <AppIcon name="play" color="#FFF" size={14} />
                  <Text className="text-xs font-bold text-white">
                    {english ? "Watch trailer" : "Trailer ansehen"}
                  </Text>
                </Pressable>
              )}

              {tmdbMovieUrl ? (
                <Pressable
                  onPress={() => openWebUrl(tmdbMovieUrl)}
                  accessibilityRole="button"
                  className="bg-secondary flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-80"
                  style={{ borderCurve: "continuous", minHeight: 44 }}
                >
                  <AppIcon name="film" size={14} color={primaryColor} />
                  <Text className="text-foreground text-xs font-semibold">
                    {english ? "Open TMDB" : "TMDB öffnen"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>

        {/* Overview & Metadata Sections */}
        {(Boolean(meta?.overview) ||
          directors.length > 0 ||
          cast.length > 0 ||
          productionCompanies.length > 0 ||
          keywords.length > 0) && (
          <>
            <View className="bg-border/40 h-[1px]" />
            <View className="gap-3">
              {meta?.overview && (
                <View className="gap-1">
                  <Text className="text-foreground text-sm font-bold tracking-tight">
                    {english ? "Synopsis" : "Beschreibung"}
                  </Text>
                  <Text className="text-muted-foreground text-sm leading-relaxed">
                    {meta.overview}
                  </Text>
                </View>
              )}

              {/* Directors */}
              {directors.length > 0 && (
                <View className="gap-1.5">
                  <Text className="text-foreground text-xs font-bold tracking-tight">
                    {english ? "Directors" : "Regie"}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {directors.map((d) => (
                      <Pressable
                        key={`dir-${d.id}`}
                        onPress={() =>
                          openWebUrl(
                            `https://www.themoviedb.org/person/${d.id}`,
                          )
                        }
                        className="bg-muted border-border/60 active:bg-muted/80 rounded-lg border px-2.5 py-1"
                      >
                        <Text className="text-foreground text-xs font-medium">
                          {d.name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              {/* Cast */}
              {cast.length > 0 && (
                <View className="gap-1.5">
                  <Text className="text-foreground text-xs font-bold tracking-tight">
                    {english ? "Cast" : "Besetzung"}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {cast.map((a) => (
                      <Pressable
                        key={`cast-${a.id}`}
                        onPress={() =>
                          openWebUrl(
                            `https://www.themoviedb.org/person/${a.id}`,
                          )
                        }
                        className="bg-muted border-border/60 active:bg-muted/80 rounded-lg border px-2.5 py-1"
                      >
                        <Text className="text-foreground text-xs font-medium">
                          {a.name}
                          {a.character ? ` (${a.character})` : ""}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              {/* Production Companies / Studios */}
              {productionCompanies.length > 0 && (
                <View className="gap-1.5">
                  <Text className="text-foreground text-xs font-bold tracking-tight">
                    {english ? "Studio / production" : "Studio / Produktion"}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {productionCompanies.map((studio) => (
                      <Pressable
                        key={`studio-${studio.id}`}
                        onPress={() =>
                          openWebUrl(
                            `https://www.themoviedb.org/company/${studio.id}`,
                          )
                        }
                        className="bg-muted border-border/60 active:bg-muted/80 rounded-lg border px-2.5 py-1"
                      >
                        <Text className="text-foreground text-xs font-medium">
                          {studio.name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              {/* Keywords */}
              {keywords.length > 0 && (
                <View className="gap-1.5">
                  <Text className="text-foreground text-xs font-bold tracking-tight">
                    {english ? "Keywords" : "Stichwörter"}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {keywords.map((kw) => (
                      <Pressable
                        key={`kw-${kw.id}`}
                        onPress={() =>
                          openWebUrl(
                            `https://www.themoviedb.org/keyword/${kw.id}`,
                          )
                        }
                        className="bg-muted/50 border-border/40 rounded-full border px-2 py-0.5"
                      >
                        <Text className="text-muted-foreground text-[10px] font-medium">
                          #{kw.name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}
            </View>
          </>
        )}
      </View>

      {/* Showings per Cinema */}
      <View className="gap-3">
        <Text className="text-foreground text-lg font-bold tracking-tight">
          {english ? "Cinemas & showings" : "Kinos & Vorstellungen"}
        </Text>
        {!hasVerifiedProgramme && (
          <Pressable
            accessibilityRole="button"
            onPress={retryProgramme}
            className="py-3"
          >
            <Text className="text-muted-foreground">
              {english
                ? "Showings are displayed only after checking current availability. Reload."
                : "Vorstellungen werden erst nach aktueller Prüfung angezeigt. Erneut laden."}
            </Text>
          </Pressable>
        )}
        {hasVerifiedProgramme && movie.cinemas.length === 0 && (
          <Text className="text-muted-foreground">
            {english
              ? "No upcoming showings for this programme day."
              : "Keine kommenden Vorstellungen für diesen Spieltag."}
          </Text>
        )}
        {hasVerifiedProgramme &&
          movie.cinemas.map(({ cinema, showings }) => (
            <CinemaShowingsCard
              key={cinema.id}
              cinema={cinema}
              showings={showings}
              movieName={movie.name}
              onCinemaPress={() =>
                router.push({
                  pathname: "/cinema/[cinemaSlug]",
                  params: {
                    cinemaSlug: cinema.slug,
                    cinemaId: String(cinema.id),
                    name: cinema.name,
                    date: date ? scheduleDateKey(date) : undefined,
                  },
                })
              }
            />
          ))}
      </View>
    </ScrollView>
  );
}
