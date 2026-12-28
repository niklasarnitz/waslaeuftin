import { screeningLabels } from "@waslaeuftin/helpers/screeningLabels";

const messages: Record<string, string> = {
  Vergangen: "Past",
  "Nicht mehr gelistet": "No longer listed",
  Ausverkauft: screeningLabels.Ausverkauft,
  "Bitte wähle verfügbare Vorstellungen innerhalb der nächsten 180 Tage.":
    "Please choose available screenings within the next 180 days.",
  "Die Abstimmung hat sich geändert. Bitte neu laden.":
    "The poll has changed. Please reload.",
  "Keine eigene Abstimmung oder Stimme zum Verbinden.":
    "There is no poll or vote of yours to link.",
  "Der Termin steht bereits fest.": "A screening has already been chosen.",
  "Bitte stimme über alle verfügbaren Termine ab.":
    "Please vote on every available screening.",
  "Deine Stimme hat sich geändert. Bitte neu laden.":
    "Your vote has changed. Please reload.",
  "Stimmen haben sich geändert. Bitte neu laden.":
    "Votes have changed. Please reload.",
  "Wähle einen passenden Termin als Favoriten.":
    "Choose a screening you can attend as your favourite.",
  "Diese Abstimmung ist voll.": "This poll is full.",
  "Ungültiger Verwaltungslink.": "Invalid management link.",
};

export const pollStatus = (status: string, english: boolean) =>
  english ? (messages[status] ?? status) : status;

const detailLabels: Record<string, string> = {
  ...screeningLabels,
  Deutsch: "German",
  Englisch: "English",
  "Online buchbar": "Book online",
  "Online nicht buchbar": "Online booking unavailable",
  Reservierbar: "Reservations available",
  Audiodeskription: "Audio description",
};

export const pollDetails = (details: string, english: boolean) =>
  english
    ? details
        .split(" · ")
        .map(
          (label) =>
            detailLabels[label] ??
            (/^ab \d/.test(label) ? label.replace(/^ab /, "from ") : label),
        )
        .join(" · ")
    : details;

// Do not expose untranslated validation or transport errors to English users.
// Known domain errors retain their actionable guidance without changing APIs.
export const pollError = (message: string, english: boolean) =>
  english
    ? (messages[message] ??
      "Something went wrong. Please reload and try again.")
    : message;
