import { parseWallTime } from "@waslaeuftin/cinema-providers/internal/providers/parseWallTime";

export function parseLondonTime(value: string): Date {
  return parseWallTime(value, "Europe/London");
}
