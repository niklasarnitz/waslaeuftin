import moment from "moment-timezone";

import type { Cinema } from "@waslaeuftin/db";
import { categorizeShowingTags, normalizeMovieTitle } from "@waslaeuftin/core";
import {
  getScheduleTimeZone,
  parseProgrammeDate,
} from "@waslaeuftin/core/date";

export const PROGRAMME_STALE_MS = 36 * 60 * 60 * 1000;

export { parseProgrammeDate };

export function freshness(updated: Date | null, now = new Date()) {
  if (!updated || updated.getTime() > now.getTime()) return "unknown";
  return now.getTime() - updated.getTime() > PROGRAMME_STALE_MS
    ? "stale"
    : "current";
}

export function programmeDayLabel(
  date?: string,
  country = "GERMANY",
  now = new Date(),
  relativeTomorrow = true,
  english = false,
) {
  const timeZone = getScheduleTimeZone(country);
  const selectedDate = parseProgrammeDate(date);
  const selected = selectedDate
    ? moment(selectedDate).tz(timeZone)
    : moment(now).tz(timeZone);
  if (
    relativeTomorrow &&
    selected.isSame(moment(now).tz(timeZone).add(1, "day"), "day")
  )
    return english ? "tomorrow" : "morgen";
  return selected.isSame(moment(now).tz(timeZone), "day")
    ? english
      ? "today"
      : "heute"
    : english
      ? `on ${selected.locale("en").format("D MMMM YYYY")}`
      : `am ${selected.format("DD.MM.YYYY")}`;
}

export function programmeTitle(
  place: string,
  date?: string,
  now = new Date(),
  country = "GERMANY",
  english = false,
) {
  const label = programmeDayLabel(date, country, now, false, english);
  if (english)
    return `Cinema programme ${place} – Films & showtimes ${label} | wasläuft.in`;
  return `Kinoprogramm ${place} – Filme & Spielzeiten ${label} | wasläuft.in`;
}

export interface HighlightShowing {
  dateTime: Date;
  rawMovieName: string;
  showingAdditionalData: string[];
  movie: { id?: number; name: string };
  cinema: { id?: number; name: string; slug: string; country: string };
}

export function buildHighlights(
  showings: HighlightShowing[],
  now = new Date(),
) {
  const local = (s: HighlightShowing) =>
    moment(s.dateTime).tz(getScheduleTimeZone(s.cinema.country));
  const boundary = (s: HighlightShowing, days: number) =>
    moment(now)
      .tz(getScheduleTimeZone(s.cinema.country))
      .add(days, "days")
      .startOf("day")
      .valueOf();
  const upcoming = showings
    .filter(
      (s) =>
        s.dateTime.getTime() >= now.getTime() &&
        s.dateTime.getTime() < boundary(s, 8),
    )
    .sort(
      (a, b) =>
        a.dateTime.getTime() - b.dateTime.getTime() ||
        a.movie.name.localeCompare(b.movie.name, "de") ||
        a.cinema.slug.localeCompare(b.cinema.slug),
    );
  const today = upcoming.filter((s) => s.dateTime.getTime() < boundary(s, 1));
  const section = (items: HighlightShowing[]) => {
    const seen = new Set<string | number>();
    return {
      count: items.length,
      items: items
        .filter((s) => {
          const key = s.movie.id ?? s.movie.name;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 4),
    };
  };
  return {
    evening: section(today.filter((s) => local(s).hour() >= 18)),
    original: section(
      today.filter((s) => {
        const tags = categorizeShowingTags(
          normalizeMovieTitle(s.rawMovieName).tags,
          s.showingAdditionalData,
        ).prominentTags;
        return tags.some((t) => ["OV", "OmU", "OmeU", "OmEU"].includes(t));
      }),
    ),
    upcoming: section(
      upcoming.filter((s) => s.dateTime.getTime() >= boundary(s, 1)),
    ),
  };
}

export function mapUrl(cinema: {
  name: string;
  city: { name: string };
  latitude: number | null;
  longitude: number | null;
}) {
  const destination =
    cinema.latitude !== null && cinema.longitude !== null
      ? `${cinema.latitude},${cinema.longitude}`
      : `${cinema.name}, ${cinema.city.name}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destination)}`;
}

export function ticketSource(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol)) return null;
    return { url: parsed.href, name: parsed.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

export function programmeProviders(
  cinema: Pick<
    Cinema,
    | "name"
    | "cinemaxxVueCinemasMetadataId"
    | "cineStarCinemaId"
    | "cinfinityCinemaId"
    | "cineplexCinemaId"
    | "comtradaCineOrderMetadataId"
    | "kinoHeldCinemasMetadataId"
    | "isKinoTicketsExpress"
    | "dolphinHost"
    | "cinetixxCinemaId"
    | "premiumKinoSubdomain"
    | "cineplexxAtCinemaId"
    | "italyProvider"
    | "myVueCinemaId"
    | "everymanCinemaId"
    | "showcaseCinemaId"
    | "picturehouseCinemaId"
    | "theLightSlug"
    | "odeonCinemaId"
    | "cineworldCinemaId"
    | "merlinSlug"
    | "picturedromeSlug"
    | "reelSlug"
    | "welshIndependentSlug"
    | "irelandProvider"
    | "denmarkProvider"
  >,
) {
  return [
    cinema.italyProvider === "TheSpace"
      ? "The Space Cinema"
      : cinema.italyProvider === "UciItalia"
        ? "UCI Cinemas"
        : cinema.italyProvider,
    cinema.myVueCinemaId ? "Vue" : null,
    cinema.everymanCinemaId ? "Everyman" : null,
    cinema.showcaseCinemaId ? "Showcase" : null,
    cinema.picturehouseCinemaId ? "Picturehouse" : null,
    cinema.theLightSlug ? "The Light" : null,
    cinema.odeonCinemaId ? "ODEON" : null,
    cinema.cineworldCinemaId ? "Cineworld" : null,
    cinema.merlinSlug ? "Merlin Cinemas" : null,
    cinema.picturedromeSlug ? "Picturedrome" : null,
    cinema.reelSlug ? "REEL Cinemas" : null,
    cinema.welshIndependentSlug ? cinema.name : null,
    cinema.denmarkProvider === "VueDK"
      ? "Vue"
      : cinema.denmarkProvider === "NordiskFilm"
        ? "Nordisk Film Biografer"
        : cinema.denmarkProvider === "EBillet"
          ? "eBillet"
          : cinema.denmarkProvider,
    cinema.irelandProvider === "OdeonIE"
      ? "ODEON"
      : cinema.irelandProvider === "CineworldIE"
        ? "Cineworld"
        : cinema.irelandProvider === "MoviesAt"
          ? "Movies@"
          : cinema.irelandProvider === "Arc"
            ? "Arc Cinema"
            : cinema.irelandProvider,
    cinema.cinemaxxVueCinemasMetadataId !== null ? "CinemaxX" : null,
    cinema.cineStarCinemaId !== null ? "CineStar" : null,
    cinema.cinfinityCinemaId !== null ? "cinfinity" : null,
    cinema.cineplexCinemaId !== null ? "Cineplex" : null,
    cinema.comtradaCineOrderMetadataId !== null ? "CineOrder" : null,
    cinema.kinoHeldCinemasMetadataId !== null ? "Kinoheld" : null,
    cinema.isKinoTicketsExpress ? "KinoTickets Express" : null,
    cinema.dolphinHost ? "Dolphin / Cinster" : null,
    cinema.cinetixxCinemaId ? "Cinetixx" : null,
    cinema.premiumKinoSubdomain !== null ? "Premiumkino" : null,
    cinema.cineplexxAtCinemaId !== null ? "Cineplexx" : null,
  ].filter((name): name is string => name !== null);
}
