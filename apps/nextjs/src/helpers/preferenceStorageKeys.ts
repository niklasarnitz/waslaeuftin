import type { AccountPreferences } from "./accountPreferences";

/** Keep these stable: existing browsers and account sync share the same keys. */
export const PREFERENCE_VALUE_KEYS = {
  language: "waslaeuftin_language",
  format: "waslaeuftin_format",
  source: "waslaeuftin_recommendation_source",
  view: "waslaeuftin_view",
  sort: "waslaeuftin_sort_by",
} satisfies Record<keyof AccountPreferences["values"], string>;
