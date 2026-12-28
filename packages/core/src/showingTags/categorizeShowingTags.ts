import { getHoursInTimeZone } from "../date/index";
import { screeningTickets, TICKET_OPTIONS } from "./tickets";

export interface CategorizedShowingTags {
  prominentTags: string[];
  /** Raw labels without a format badge, plus all room and access labels. */
  infoItems: string[];
  /** The room as the cinema names it; null if unnamed or contradictory. */
  auditorium: string | null;
  /** Explicitly stated ACCESSIBILITY_OPTIONS, in that order. */
  accessibility: string[];
}

interface ProminentRule {
  id: string;
  label: string;
  regex: RegExp;
  order: number;
}

const PROMINENT_RULES: ProminentRule[] = [
  // Version / Language
  {
    id: "ov",
    label: "OV",
    regex: /\b(ov|original\s*version)\b/i,
    order: 10,
  },
  {
    id: "omu",
    label: "OmU",
    regex: /\b(omud?|original\s*mit\s*untertiteln?)\b/i,
    order: 11,
  },
  { id: "omeu", label: "OmEU", regex: /\bomeu\b/i, order: 12 },
  {
    id: "english",
    label: "Englisch",
    regex:
      /^(?:lang_en|(?:(?:sprache|ton|audio):\s*|ov\s*\(?)?(?:english|englisch)\)?)$/i,
    order: 13,
  },

  // Special / Film Formats
  { id: "70mm", label: "70mm", regex: /\b70\s*-?\s*mm\b/i, order: 20 },
  { id: "35mm", label: "35mm", regex: /\b35\s*-?\s*mm\b/i, order: 21 },
  { id: "imax", label: "IMAX", regex: /\bimax(?:\s*3d)?\b/i, order: 22 },

  // Projection / Visual
  { id: "3d", label: "3D", regex: /\b(?:imax)?3d\b/i, order: 30 },
  { id: "4k", label: "4K", regex: /\b4k\b/i, order: 31 },
  { id: "laser", label: "Laser", regex: /\blaser\b/i, order: 32 },
  { id: "hfr", label: "HFR", regex: /\bhfr\b/i, order: 33 },
  {
    id: "screenx",
    label: "ScreenX",
    regex: /\b(screenx|screen\s*x)\b/i,
    order: 34,
  },
  { id: "4dx", label: "4DX", regex: /\b4dx\b/i, order: 35 },
  { id: "2d", label: "2D", regex: /\b2d\b/i, order: 36 },
  { id: "isense", label: "iSense", regex: /\bi-?sense\b/i, order: 37 },
  {
    id: "dolby_vision",
    label: "Dolby Vision",
    regex: /\bdolby\s*vision\b/i,
    order: 38,
  },

  // Experience / Sound / Motion
  {
    id: "atmos",
    label: "Atmos",
    regex: /\b(dolby\s*atmos|atmos)\b/i,
    order: 40,
  },
  { id: "dbox", label: "D-BOX", regex: /\b(d-box|dbox)\b/i, order: 41 },
  {
    id: "dolby_cinema",
    label: "Dolby Cinema",
    regex: /\bdolby\s*cinema\b/i,
    order: 42,
  },
  { id: "vmax", label: "V-MAX", regex: /\b(v-max|vmax)\b/i, order: 43 },
  { id: "onyx", label: "Onyx", regex: /\bonyx\b/i, order: 44 },
  {
    id: "dolby_71",
    label: "Dolby 7.1",
    regex: /\bdolby\s*(?:digital\s*|surround\s*)*7[.,]1\b/i,
    order: 45,
  },
];

const ACCESSIBILITY_RULES: { label: string; regex: RegExp }[] = [
  {
    // Seats must be named: "Rollstuhl" or "Barrierefrei" alone is no guarantee.
    label: "Rollstuhlplätze",
    regex:
      /\brollstuhl(?:fahrer(?:innen)?)?[\s-]*(?:stell)?pl(?:a|ä|ae)tz(?:en?)?\b|\bpl(?:a|ä|ae)tze?\s+für\s+rollstuhlfahrer|\bwheelchair\s+(?:spaces?|seats?)\b/i,
  },
  {
    label: "Audiodeskription",
    regex:
      /\baudio[\s-]*(?:deskription|description)\b|^(?:greta[: ]+)?hörfilm\b/i,
  },
  {
    label: "SDH",
    regex:
      /\bsdh\b|\b(?:untertiteln?|ut)\s+für\s+(?:\S+\s+){0,3}?(?:gehörlos|schwerhörig|hörgeschädigt|hörbehindert|hörbeeinträchtigt)|\bsubtitles\s+for\s+(?:the\s+)?(?:deaf|hard[\s-]of[\s-]hearing)\b/i,
  },
  {
    // The app or a standalone label, never a person called Greta.
    label: "GRETA",
    regex:
      /\bgreta[\s-]*app\b|\bgreta\s*(?:&|\+|und|and)\s*starks\b|(?:^|[,;|/(])\s*greta\s*(?=$|[,;|/)])/i,
  },
  {
    label: "Hörschleife",
    regex:
      /\bh(?:ö|oe)rschleifen?\b|\binduktions(?:h(?:ö|oe)r)?schleifen?\b|\binduktive\s+h(?:ö|oe)ranlage\b/i,
  },
];

/** Labels that also serve as IDs in `ShowingFilterOptions.selectedTags`. */
export const ACCESSIBILITY_OPTIONS: readonly string[] = ACCESSIBILITY_RULES.map(
  (rule) => rule.label,
);

/** Negations, exhausted seats and vague promises. */
const UNCONFIRMED =
  /\?|(?<![\d.,])0(?![\d.,])|\b(?:kein\w*|nicht|ohne|nein|no|not|non|without|unavailable|ausverkauft|sold\s+out|belegt|vergeben|entfällt|defekt|außer\s+betrieb|leider|evtl|eventuell|ggf|gegebenenfalls|vielleicht|möglicherweise|maybe|teilweise|unklar|unbekannt|geplant|demnächst|(?:auf|nach)\s+(?:anfrage|absprache|anmeldung)|on\s+request)\b/i;

const matchesRule = (rule: ProminentRule, label: string) =>
  rule.regex.test(label) &&
  !/\b(?:kein\w*|nicht|ohne|no|not|without)\b/i.test(label);

const GENERIC_ACCESS =
  /rollstuhl|barriere(?:frei|arm)|wheelchair|\baccessib(?:le|ility)\b/i;

const isAccessLabel = (label: string) =>
  GENERIC_ACCESS.test(label) ||
  ACCESSIBILITY_RULES.some((rule) => rule.regex.test(label));

/** A label that denies or qualifies an option outweighs one that claims it. */
const parseAccessibility = (labels: string[]): string[] => {
  const normalized = labels.map((label) => label.normalize("NFC"));
  return ACCESSIBILITY_RULES.filter((rule) => {
    const evidence = normalized.filter((label) => rule.regex.test(label));
    return (
      evidence.length > 0 && !evidence.some((label) => UNCONFIRMED.test(label))
    );
  }).map((rule) => rule.label);
};

// The number must stand alone, so "Kino 3D", "Kino 35 mm" and "Kino 2026" are
// not rooms.
const ROOM_NUMBER =
  /\b(?:kino|saal|leinwand|screen|auditorium)\s*(?:nr\.?\s*)?(\d{1,2}[a-c]?)(?![\wäöüß]|[.:]\d|\s*mm\b)/i;
const ROOM_AT_START = new RegExp(
  `^${ROOM_NUMBER.source}(?:\\s+(?:isense|imax|xl|screenx|4dx|onyx|v-?max|dolby\\s+cinema)\\b)*`,
  "i",
);
const NAMED_ROOM =
  /^(?:große|kleine|goldene|rote|blaue|grüne|gelbe|obere|untere)r\s+saal$/i;

const startsWithTag = (text: string) =>
  [...PROMINENT_RULES, ...ACCESSIBILITY_RULES].some(
    (rule) => rule.regex.exec(text)?.index === 0,
  );

const parseRoom = (label: string): { key: string; label: string } | null => {
  for (const part of label.normalize("NFC").split(/[,;|()]|\s[-–]\s/)) {
    const text = part.trim();
    if (NAMED_ROOM.test(text)) return { key: text.toLowerCase(), label: text };
    const match = ROOM_AT_START.exec(text);
    if (!match?.[1]) continue;
    // Any other continuation, as in "Kino 2 für 1", is not a room label.
    const rest = text.slice(match[0].length).trim();
    if (rest && !startsWithTag(rest)) continue;
    return {
      key: match[1].toLowerCase().replace(/^0+(?=\d)/, ""),
      label: match[0],
    };
  }
  return null;
};

const parseAuditorium = (labels: string[]): string | null => {
  const rooms = labels.map(parseRoom).filter((room) => room !== null);
  if (new Set(rooms.map((room) => room.key)).size !== 1) return null;
  // "Kino 02 iSense" says more than "Kino 2".
  return rooms.reduce((best, room) =>
    room.label.length > best.label.length ? room : best,
  ).label;
};

export function categorizeShowingTags(
  titleTags: string[] = [],
  additionalData?: string[] | null,
  english = false,
): CategorizedShowingTags {
  const parts = additionalData ?? [];

  const matchedRules = new Map<string, { label: string; order: number }>();
  const infoItems: string[] = [];

  const processItem = (item: string, isFromTitle: boolean) => {
    const trimmed = item.trim();
    if (!trimmed) return;

    let matchedProminent = false;

    for (const rule of PROMINENT_RULES) {
      if (matchesRule(rule, trimmed)) {
        matchedProminent = true;
        matchedRules.set(
          rule.id,
          english && rule.id === "english"
            ? { ...rule, label: "English" }
            : rule,
        );
      }
    }

    if (
      !isFromTitle &&
      (!matchedProminent ||
        ROOM_NUMBER.test(trimmed) ||
        isAccessLabel(trimmed.normalize("NFC")))
    ) {
      if (
        !infoItems.some(
          (existing) => existing.toLowerCase() === trimmed.toLowerCase(),
        )
      ) {
        infoItems.push(trimmed);
      }
    }
  };

  for (const tag of titleTags) {
    processItem(tag, true);
  }

  for (const part of parts) {
    processItem(part, false);
  }

  const imax = matchedRules.get("imax");
  if (imax && matchedRules.delete("3d")) {
    matchedRules.set("imax", { ...imax, label: "IMAX 3D" });
  }

  const prominentTags = Array.from(matchedRules.values())
    .sort((a, b) => a.order - b.order)
    .map((item) => item.label);

  return {
    prominentTags,
    infoItems,
    auditorium: parseAuditorium(parts),
    accessibility: parseAccessibility([...titleTags, ...parts]),
  };
}

export interface ShowingFilterOptions {
  selectedTags: string[]; // e.g. ["OV", "OmU", "3D", "IMAX", "70mm/35mm", "Atmos", "SDH"]
  timeWindow: "all" | "14" | "18" | "21"; // "14" = ab 14:00, "18" = ab 18:00, "21" = ab 21:00
}

export function isShowingMatchingFilters(
  showingDateTime: Date | string,
  showingTags: string[],
  filters: ShowingFilterOptions,
  /** Time zone of the cinema; the time window is in its local time. */
  timeZone?: string,
): boolean {
  // 1. Time filter
  if (filters.timeWindow !== "all") {
    const d =
      showingDateTime instanceof Date
        ? showingDateTime
        : new Date(showingDateTime);
    if (!isNaN(d.getTime())) {
      const hour = getHoursInTimeZone(d, timeZone);
      const minHour = parseInt(filters.timeWindow, 10);
      if (hour < minHour) {
        return false;
      }
    }
  }

  // 2. Tags filter
  if (filters.selectedTags.length > 0) {
    // Match semantic features before the display labels collapse IMAX + 3D.
    const features = new Set(
      [
        ...PROMINENT_RULES.filter((rule) =>
          showingTags.some((tag) => matchesRule(rule, tag)),
        ).map((rule) => rule.label),
        ...parseAccessibility(showingTags),
      ].map((label) => label.toUpperCase()),
    );

    // A subtitle language says nothing about the audio track. Keep these
    // specific labels in the information panel instead of collapsing them.
    if (features.has("OMEU")) features.add("OMU");
    if (features.has("OMU")) features.add("UNTERTITEL");
    for (const tag of showingTags) {
      if (
        /^(?:(?:geschlossene|deutsche|englische) )?untertitel(?:\s*:|$)|^subtitles?\b/i.test(
          tag.trim(),
        )
      )
        features.add("UNTERTITEL");
      if (
        /^(?:rollstuhl(?:platz|plätze)?|wheelchair)(?:$|\s*[:(])/i.test(
          tag.trim(),
        )
      )
        features.add("ROLLSTUHL");
      if (/\brecliner\b/i.test(tag)) features.add("RECLINER");
    }
    if (filters.selectedTags.some((tag) => TICKET_OPTIONS.includes(tag))) {
      const tickets = screeningTickets(showingTags);
      for (const status of tickets.availability)
        features.add(status.toUpperCase());
      if (tickets.price) features.add("PREIS ANGEGEBEN");
    }

    for (const filterTag of filters.selectedTags) {
      const targetUpper = filterTag.toUpperCase();
      if (
        targetUpper === "70MM" ||
        targetUpper === "35MM" ||
        targetUpper === "70MM/35MM"
      ) {
        if (!features.has("70MM") && !features.has("35MM")) {
          return false;
        }
      } else if (targetUpper === "IMAX 3D") {
        if (!features.has("IMAX") || !features.has("3D")) {
          return false;
        }
      } else {
        if (!features.has(targetUpper)) {
          return false;
        }
      }
    }
  }

  return true;
}
