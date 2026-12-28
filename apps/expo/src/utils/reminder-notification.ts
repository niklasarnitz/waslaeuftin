import { parseScheduleDate } from "@waslaeuftin/expo/utils/schedule-date";

export const REMINDER_DELIVERY_LABELS: Record<string, string> = {
  PENDING: "Wir erinnern dich, sobald der Film in deiner Kinoauswahl läuft.",
  RESERVED: "Erinnerung wird zum Versand vorbereitet…",
  SENDING: "Erinnerung wird versendet…",
  ACCEPTED: "An den Push-Dienst übergeben. Zustellung noch nicht bestätigt.",
  DELIVERED:
    "Zustellung vom Push-Dienst bestätigt. Aktuellen Spielplan ansehen.",
  UNKNOWN:
    "Zustellung unklar. Bitte prüfe den Spielplan. Kein automatischer Neuversand.",
  FAILED:
    "Zustellung fehlgeschlagen. Prüfe die Benachrichtigungsfreigabe und lege bei Bedarf eine neue Erinnerung an.",
  INVALID:
    "Push-Adresse ungültig. Öffne die App erneut und prüfe die Benachrichtigungsfreigabe.",
};

export const ENGLISH_REMINDER_DELIVERY_LABELS: Record<string, string> = {
  PENDING:
    "We’ll remind you when this film is showing at your selected cinemas.",
  RESERVED: "Preparing reminder for sending…",
  SENDING: "Sending reminder…",
  ACCEPTED: "Handed to the push service. Delivery has not yet been confirmed.",
  DELIVERED:
    "Delivery confirmed by the push service. View the current programme.",
  UNKNOWN: "Delivery is uncertain. Check the programme. No automatic resend.",
  FAILED:
    "Delivery failed. Check notification permissions and create a new reminder if needed.",
  INVALID:
    "Invalid push address. Reopen the app and check notification permissions.",
};

export interface ReminderNotificationData {
  type: "reminder";
  tmdbMovieId: number;
  movieName: string;
  cinemaId?: number;
  cinemaSlug?: string;
  date?: string;
}

export const parseReminderNotificationData = (
  data: unknown,
): ReminderNotificationData | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "reminder") return null;
  const tmdbMovieId = Number(record.tmdbMovieId);
  if (!Number.isSafeInteger(tmdbMovieId) || tmdbMovieId <= 0) return null;
  const cinemaId = Number(record.cinemaId);
  return {
    type: "reminder",
    tmdbMovieId,
    movieName: typeof record.movieName === "string" ? record.movieName : "Film",
    cinemaId:
      Number.isSafeInteger(cinemaId) && cinemaId > 0 ? cinemaId : undefined,
    cinemaSlug:
      typeof record.cinemaSlug === "string" && record.cinemaSlug.length > 0
        ? record.cinemaSlug
        : undefined,
    date:
      typeof record.date === "string" && parseScheduleDate(record.date)
        ? record.date
        : undefined,
  };
};
