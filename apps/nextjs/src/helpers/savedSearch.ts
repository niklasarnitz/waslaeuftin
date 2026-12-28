import { z } from "zod";

import { ACCESSIBILITY_OPTIONS, TICKET_OPTIONS } from "@waslaeuftin/core";
import { FORMATS } from "@waslaeuftin/helpers/programmePreferences";

export const PUSH_RETENTION_MS = 180 * 86_400_000;

export const filterGroups = [
  { name: "Fassung", tags: ["OV", "OmU", "OmeU"] },
  { name: "Bild & Ton", tags: FORMATS.slice(1) },
  { name: "Barrierefreiheit", tags: ACCESSIBILITY_OPTIONS },
  { name: "Tickets · letzter Abruf", tags: TICKET_OPTIONS },
];
const tags = new Set(filterGroups.flatMap((group) => [...group.tags]));
export const searchSchema = z.object({
  id: z.uuid(),
  cinemaIds: z.array(z.int32().positive()).min(1).max(100),
  selectedTags: z
    .array(z.string().refine((tag) => tags.has(tag)))
    .max(tags.size),
  timeWindow: z.enum(["all", "14", "18", "21"]),
  title: z.string().trim().max(100),
  frequency: z.enum(["off", "instant", "daily", "weekly"]),
});
export type Search = z.infer<typeof searchSchema>;

// Push delivery and seen matches belong to one browser, never to the account.
export const accountSearch = searchSchema.omit({ frequency: true });
export const searchKey = (search: Omit<Search, "frequency" | "id">) =>
  JSON.stringify([
    search.title.toLowerCase(),
    search.timeWindow,
    [...search.cinemaIds].sort((a, b) => a - b),
    [...search.selectedTags].sort(),
  ]);
